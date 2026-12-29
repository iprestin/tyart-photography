#!/usr/bin/env python3
"""Turn full-size originals into web images and keep galleries.json in step.

    python3 tools/process.py            # process new or changed originals
    python3 tools/process.py --force    # redo every image
    python3 tools/process.py --check    # only verify that no published image carries metadata

originals/<gallery-slug>/<anything>.jpg|jpeg|png|tif|tiff|webp|heic
  -> img/<gallery-slug>/<id>-<width>.webp and .jpg, at 800 / 1600 / 2400 px wide
     (never upscaled: a smaller original gets a single size at its own width)

Every output is a brand-new image built from pixels only: no EXIF, no GPS, no XMP, no IPTC,
no maker notes, no embedded thumbnail and no ICC profile. Colour is converted to sRGB first,
so dropping the profile doesn't shift the colours. After writing, each file is re-opened and
checked, and the script stops if anything is still attached.

galleries.json: new photos are appended to the end of their gallery (a new folder becomes a new
gallery at the end of the list). Order, captions, titles and covers that are already there are
never touched, and entries are never deleted, because photos uploaded from the studio have no original
on this Mac. To remove a photo, delete its entry in galleries.json and its files in img/.
HEIC (iPhone) needs:  pip3 install pillow-heif
"""
import io, json, math, re, sys
from pathlib import Path
from PIL import Image, ImageCms, ImageOps

ROOT = Path(__file__).resolve().parent.parent
ORIG, OUT, DATA = ROOT / "originals", ROOT / "img", ROOT / "galleries.json"
WIDTHS = (800, 1600, 2400)
QUALITY = {"webp": 80, "jpg": 82}
EXTS = {".jpg", ".jpeg", ".png", ".tif", ".tiff", ".webp", ".heic", ".heif"}
SRGB = ImageCms.createProfile("sRGB")


def slugify(s):
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-") or "photo"


def open_heic_support():
    try:
        import pillow_heif
        pillow_heif.register_heif_opener()
        return True
    except ImportError:
        return False


def to_clean_srgb(src):
    """Open, apply the camera's rotation, convert to sRGB, return a pixels-only RGB image."""
    im = Image.open(src)
    im = ImageOps.exif_transpose(im)  # bake rotation in before the EXIF that holds it is dropped
    icc = im.info.get("icc_profile")
    if im.mode not in ("RGB", "RGBA", "L"):
        im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
    if icc:
        try:
            src_prof = ImageCms.ImageCmsProfile(io.BytesIO(icc))
            im = ImageCms.profileToProfile(im, src_prof, SRGB, outputMode=im.mode if im.mode != "L" else "RGB")
        except Exception as e:  # a broken profile: keep the pixels as they are
            print(f"  ! {src.name}: colour profile unreadable ({e}), kept as-is")
    if im.mode == "RGBA":  # photos have no transparency on the site: flatten onto white
        bg = Image.new("RGB", im.size, (255, 255, 255)); bg.paste(im, mask=im.getchannel("A")); im = bg
    elif im.mode != "RGB":
        im = im.convert("RGB")
    # a fresh image from raw bytes: nothing from the original file's .info can ride along
    return Image.frombytes("RGB", im.size, im.tobytes())


def save(im, path, fmt):
    path.parent.mkdir(parents=True, exist_ok=True)
    if fmt == "jpg":
        im.save(path, "JPEG", quality=QUALITY["jpg"], optimize=True, progressive=True, subsampling="4:2:0")
    else:
        im.save(path, "WEBP", quality=QUALITY["webp"], method=6)


def metadata_blocks(raw):
    """Read the file's own structure and list any block that can hold metadata."""
    found = []
    if raw[:2] == b"\xff\xd8":  # JPEG: walk the segments up to the image data
        i = 2
        while i + 4 <= len(raw) and raw[i] == 0xFF:
            marker = raw[i + 1]
            if marker == 0xDA:  # start of scan: pixels from here on
                break
            length = int.from_bytes(raw[i + 2:i + 4], "big")
            if 0xE1 <= marker <= 0xEF or marker == 0xFE:  # APP1..APP15 (EXIF, XMP, ICC, IPTC...) or a comment
                found.append(f"JPEG APP{marker - 0xE0}" if marker != 0xFE else "JPEG comment")
            i += 2 + length
    elif raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":  # WebP: walk the chunks
        i = 12
        while i + 8 <= len(raw):
            fourcc, size = raw[i:i + 4], int.from_bytes(raw[i + 4:i + 8], "little")
            if fourcc in (b"EXIF", b"XMP ", b"ICCP"):
                found.append(f"WebP {fourcc.decode().strip()}")
            i += 8 + size + (size & 1)
    else:
        found.append("unknown format")
    return found


def assert_clean(path):
    """Refuse to continue if a written file carries any metadata."""
    with Image.open(path) as im:
        leftovers = {k for k in im.info if k in ("exif", "icc_profile", "xmp", "XML:com.adobe.xmp", "photoshop", "iptc", "comment")}
        if im.getexif():
            leftovers.add("exif")
    leftovers |= set(metadata_blocks(path.read_bytes()))
    if leftovers:
        sys.exit(f"STOP: {path.relative_to(ROOT)} still carries metadata: {sorted(leftovers)}")


def avg_hex(im):
    r, g, b = im.resize((1, 1), Image.Resampling.BOX).getpixel((0, 0))
    return f"#{r:02x}{g:02x}{b:02x}"


def focus_of(im):
    """Where the subject is, as [x, y] from 0 to 1, for cropped spots (the covers on Work keep this point in frame).
    Sports photos are a sharp athlete on a soft background, so: shrink to 96 px wide, measure sharpness (the
    Laplacian, squared), blur it so a whole body counts more than one sharp edge, lean gently toward the middle,
    take the strongest spot for x. For y (only tall photos lose top and bottom), keep near the top, where heads are:
    tested on Tyler's 12, the sharpest spot is the body and centring on it cut heads off. Covers put the focus a third
    of the way down their crop (index.html's focusPos). studio.html does the same."""
    w = 96; h = max(1, round(im.height * w / im.width))
    L = list(im.convert("L").resize((w, h), Image.Resampling.BOX).tobytes())
    px = lambda x, y: L[min(h - 1, max(0, y)) * w + min(w - 1, max(0, x))]
    S = [(4 * px(x, y) - px(x - 1, y) - px(x + 1, y) - px(x, y - 1) - px(x, y + 1)) ** 2 for y in range(h) for x in range(w)]
    r = max(2, round(w * .08))
    I = [[0.0] * (w + 1) for _ in range(h + 1)]  # integral image, for the box blur
    for y in range(h):
        row = 0.0
        for x in range(w):
            row += S[y * w + x]; I[y + 1][x + 1] = I[y][x + 1] + row
    B = [0.0] * (w * h); best, bi = -1, 0
    for y in range(h):
        for x in range(w):
            x0, x1, y0, y1 = max(0, x - r), min(w, x + r + 1), max(0, y - r), min(h, y + r + 1)
            B[y * w + x] = (I[y1][x1] - I[y0][x1] - I[y1][x0] + I[y0][x0]) / ((x1 - x0) * (y1 - y0))
            v = B[y * w + x] * math.exp(-(((x + .5) / w - .5) ** 2 + ((y + .5) / h - .45) ** 2) / (2 * .35 ** 2))
            if v > best: best, bi = v, y * w + x
    bx, by = bi % w, bi // w
    # up and down only matters for tall photos (a 4:3 cover crops their top and bottom). Sharpness finds the body,
    # not the head, and heads sit near the top of tall sports shots: keep the top, a little lower if the subject is
    return [round((bx + .5) / w, 3), round(min(.3, max(.1, (by + .5) / h - .35)), 3)]


def load_data():
    if DATA.exists():
        return json.loads(DATA.read_text())
    return {"site": {}, "galleries": []}


def process(force=False):
    heic = open_heic_support()
    data = load_data()
    galleries = {g["slug"]: g for g in data["galleries"]}
    made = skipped = 0
    if not ORIG.exists():
        sys.exit("No originals/ folder. Put photos in originals/<gallery-name>/ and run again.")
    for folder in sorted(p for p in ORIG.iterdir() if p.is_dir() and not p.name.startswith(".")):
        slug = slugify(folder.name)
        g = galleries.get(slug)
        if not g:
            g = {"slug": slug, "title": folder.name.replace("-", " ").title(), "note": "", "cover": "", "photos": []}
            data["galleries"].append(g); galleries[slug] = g
            print(f"new gallery: {slug}")
        by_id = {p["id"]: p for p in g["photos"]}
        for src in sorted(f for f in folder.iterdir() if f.suffix.lower() in EXTS):
            if src.suffix.lower() in (".heic", ".heif") and not heic:
                print(f"  ! skipped {src.name}: HEIC needs `pip3 install pillow-heif`"); continue
            pid = slugify(src.stem)
            entry = by_id.get(pid)
            first = OUT / slug / f"{pid}-{(entry or {}).get('sizes', [0])[-1]}.jpg"
            if entry and not force and first.exists() and first.stat().st_mtime >= src.stat().st_mtime:
                skipped += 1; continue
            im = to_clean_srgb(src)
            W, H = im.size
            sizes = [w for w in WIDTHS if w < W] + [min(W, WIDTHS[-1])]
            sizes = sorted(set(sizes))
            for old in (OUT / slug).glob(f"{pid}-*.*"):  # drop sizes from an earlier, different original
                old.unlink()
            for w in sizes:
                r = im if w == W else im.resize((w, round(H * w / W)), Image.Resampling.LANCZOS)
                for fmt in ("webp", "jpg"):
                    p = OUT / slug / f"{pid}-{w}.{fmt}"
                    save(r, p, fmt); assert_clean(p)
            info = {"w": W if W <= WIDTHS[-1] else WIDTHS[-1], "h": round(H * min(W, WIDTHS[-1]) / W), "sizes": sizes, "c": avg_hex(im)}
            if not entry or "focus" not in entry or entry.get("focusAuto", True):
                info["focus"] = focus_of(im)  # a focus Tyler set by hand in the Studio is kept
            if entry:
                entry.update(info)
            else:
                g["photos"].append({"id": pid, "caption": "", **info}); by_id[pid] = g["photos"][-1]
            if not g["cover"]:
                g["cover"] = pid
            made += 1
            print(f"  {slug}/{pid}  {W}×{H} -> {', '.join(map(str, sizes))}")
    # photos without a focus yet (older ones, or Studio uploads from before it existed): work it out from img/
    for g in data["galleries"]:
        for p in g["photos"]:
            if "focus" not in p:
                f = OUT / g["slug"] / f"{p['id']}-{p['sizes'][0]}.jpg"
                if f.exists():
                    with Image.open(f) as im: p["focus"] = focus_of(im.convert("RGB"))
                    print(f"  focus {g['slug']}/{p['id']}: {p['focus']}")
    DATA.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    write_sitemap(data)
    print(f"done: {made} processed, {skipped} unchanged. galleries.json updated.")


def check():
    files = [p for p in OUT.rglob("*") if p.suffix in (".jpg", ".webp")]
    for p in files:
        assert_clean(p)
    print(f"ok: {len(files)} published images, none carry metadata")


SITE = "https://tyartphotography.com/"


def write_sitemap(data):
    """sitemap.xml: the home page and, as Google image entries, every photo at its largest size, so the photos can show
    beside the site in search results. studio.html's sitemapXML() writes the same file when Tyler publishes."""
    from xml.sax.saxutils import escape
    imgs = []
    for g in data.get("galleries", []):
        if g.get("hidden"):  # an unpublished holding folder: only the Studio shows it
            continue
        for ph in g.get("photos", []):
            if not ph.get("sizes"):
                continue
            url = f"{SITE}img/{g['slug']}/{ph['id']}-{max(ph['sizes'])}.jpg"
            cap = ph.get("caption") or f"{g.get('title', '')}, photographed by Tyler Artis"
            imgs.append(f"    <image:image><image:loc>{escape(url)}</image:loc><image:caption>{escape(cap)}</image:caption></image:image>")
    xml = ('<?xml version="1.0" encoding="UTF-8"?>\n'
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n'
           f'  <url>\n    <loc>{SITE}</loc>\n' + "\n".join(imgs) + '\n  </url>\n'
           f'  <url><loc>{SITE}about/</loc></url>\n</urlset>\n')
    (ROOT / "sitemap.xml").write_text(xml)


if __name__ == "__main__":
    if "--check" in sys.argv:
        check()
    else:
        process(force="--force" in sys.argv)
        check()
