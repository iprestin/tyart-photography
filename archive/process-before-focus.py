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
import io, json, re, sys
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
            if entry:
                entry.update(info)
            else:
                g["photos"].append({"id": pid, "caption": "", **info}); by_id[pid] = g["photos"][-1]
            if not g["cover"]:
                g["cover"] = pid
            made += 1
            print(f"  {slug}/{pid}  {W}×{H} -> {', '.join(map(str, sizes))}")
    DATA.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    print(f"done: {made} processed, {skipped} unchanged. galleries.json updated.")


def check():
    files = [p for p in OUT.rglob("*") if p.suffix in (".jpg", ".webp")]
    for p in files:
        assert_clean(p)
    print(f"ok: {len(files)} published images, none carry metadata")


if __name__ == "__main__":
    if "--check" in sys.argv:
        check()
    else:
        process(force="--force" in sys.argv)
        check()
