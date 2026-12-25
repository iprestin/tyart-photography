/* ═══════════════════════════════════════════════════════════════════════════
   More glossy candy equipment, in the same system as candy.js:
   soccer ball, baseball, bat, running spike.

   ITEMS[name] = { scale, turn: [x, y, z] (Euler), build(THREE, utils) → [{ geo, mat }] }
     utils = { mergeVertices, mergeGeometries } (passed in: this file imports nothing)
     geo   = indexed BufferGeometry: position, aGroove (0..1, darkens seams), optional aPanel (0..1, second colour)
     mat   = { params: MeshPhysicalMaterial params, groove: [hex, mix, ao], rim: [hex, amount], micro?: [1, freq, amp], panel?: hex }
   Model space as in candy.js before its y flip: x right, y up, z toward the viewer.
   Every object is built with its longest half-extent about 1 (the basketball's radius); `scale` is the
   art-directed size next to the basketball (1.00). candy.js fits each model to its collider's box anyway.
   ═══════════════════════════════════════════════════════════════════════════ */

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const clamp01 = x => Math.min(1, Math.max(0, x));
const profile = (d, w) => { const s = d / w; return s < 1 ? (1 - s * s) ** 2 : 0; };
const smax = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.max(a, b) + h * h * k * .25; };

/* a catmull-rom through drawn points [[x, y], ...] (x increasing), evaluated at x */
function curve(pts) {
  return x => {
    if (x <= pts[0][0]) return pts[0][1];
    if (x >= pts[pts.length - 1][0]) return pts[pts.length - 1][1];
    let i = 0; while (x > pts[i + 1][0]) i++;
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    const t = (x - p1[0]) / (p2[0] - p1[0]), t2 = t * t, t3 = t2 * t;
    return .5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
  };
}

/* a tube of rings along x: ring i is a list of [x, y, z] (NV each), closed with a pole at each end.
   extra per-vertex attributes come from attr(i, j) → { groove, panel } */
function ringMesh(THREE, rings, poleA, poleB, attr, poleAttr = [{ groove: 0, panel: 0 }, { groove: 0, panel: 0 }]) {
  const NU = rings.length, NV = rings[0].length, pos = [], gr = [], pn = [], idx = [];
  pos.push(...poleA); gr.push(poleAttr[0].groove); pn.push(poleAttr[0].panel);
  for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) { pos.push(...rings[i][j]); const a = attr(i, j); gr.push(a.groove); pn.push(a.panel); }
  pos.push(...poleB); gr.push(poleAttr[1].groove); pn.push(poleAttr[1].panel);
  const ring = i => 1 + i * NV, last = 1 + NU * NV;
  for (let j = 0; j < NV; j++) { const j1 = (j + 1) % NV; idx.push(0, ring(0) + j1, ring(0) + j); }
  for (let i = 0; i < NU - 1; i++) for (let j = 0; j < NV; j++) { const j1 = (j + 1) % NV, a = ring(i) + j, b = ring(i) + j1, c = ring(i + 1) + j, d = ring(i + 1) + j1; idx.push(a, b, c, b, d, c); }
  for (let j = 0; j < NV; j++) { const j1 = (j + 1) % NV; idx.push(last, ring(NU - 1) + j, ring(NU - 1) + j1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aGroove', new THREE.Float32BufferAttribute(gr, 1));
  g.setAttribute('aPanel', new THREE.Float32BufferAttribute(pn, 1));
  g.setIndex(idx);
  // faces outward: test one triangle in the middle against the ring's centre
  g.computeVertexNormals();
  const k = ring(NU >> 1), n = g.attributes.normal, P = g.attributes.position;
  let cy = 0, cz = 0; for (let j = 0; j < NV; j++) { cy += P.getY(ring(NU >> 1) + j); cz += P.getZ(ring(NU >> 1) + j); } cy /= NV; cz /= NV;
  if (n.getY(k) * (P.getY(k) - cy) + n.getZ(k) * (P.getZ(k) - cz) < 0) { idx.reverse(); g.setIndex(idx); }
  g.deleteAttribute('normal');
  return g;
}

/* unit sphere with seams from a function: v → { groove, panel, dist } (clay.html's seamSphere, plus candy puff) */
function seamSphere(THREE, mergeVertices, detail, o, fn) {
  let g = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
  const p = g.attributes.position, n = p.count, gr = new Float32Array(n), pn = new Float32Array(n), v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(p, i).normalize(); const { groove, panel = 0, dist = 1 } = fn(v);
    const r = 1 + o.bulge * smooth(0, o.puffW, dist) - o.depth * groove;
    p.setXYZ(i, v.x * r, v.y * r, v.z * r); gr[i] = groove; pn[i] = panel;
  }
  g.setAttribute('aGroove', new THREE.BufferAttribute(gr, 1)); g.setAttribute('aPanel', new THREE.BufferAttribute(pn, 1));
  return g;
}

/* ── soccer ball: 12 pentagons (icosahedron corners), 20 hexagons (its face centres), as in clay.html style 5 ── */
function soccer(THREE, { mergeVertices }) {
  const ico = mergeVertices(new THREE.IcosahedronGeometry(1, 0).deleteAttribute('normal').deleteAttribute('uv'));
  const P = [], H = [], pa = ico.attributes.position, ix = ico.index.array;
  for (let i = 0; i < pa.count; i++) P.push(new THREE.Vector3().fromBufferAttribute(pa, i).normalize());
  for (let i = 0; i < ix.length; i += 3) H.push(P[ix[i]].clone().add(P[ix[i + 1]]).add(P[ix[i + 2]]).normalize());
  const W = .045;
  const fn = v => {
    let d1 = 9, d2 = 9, k1 = 0, k2 = 0; // nearest and second-nearest centres (with the pentagon bias), and whether each is a pentagon
    const test = (q, bias, isP) => { const d = Math.acos(Math.min(1, v.dot(q))) + bias;
      if (d < d1) { d2 = d1; k2 = k1; d1 = d; k1 = isP; } else if (d < d2) { d2 = d; k2 = isP; } };
    for (const q of P) test(q, .077, 1); for (const q of H) test(q, 0, 0);
    const s = (d2 - d1) / 2; // distance to the seam
    // a continuous panel value that crosses .5 exactly on the seam, so the colour edge is clean between vertices
    const panel = k1 === k2 ? k1 : clamp01(.5 + (k1 ? 1 : -1) * s / .03);
    return { groove: profile(s, W), panel, dist: s };
  };
  const geo = seamSphere(THREE, mergeVertices, 26, { depth: .035, bulge: .018, puffW: .11 }, fn); // 7,292 vertices
  return [{ geo, mat: {
    params: { color: '#f7f8fc', roughness: .28, clearcoat: .8, clearcoatRoughness: .15, sheen: .4, sheenColor: '#ffffff', sheenRoughness: .4 },
    groove: ['#7d8cc4', .5, .12], rim: ['#b9caff', .3], panel: '#3d6cf5' } }];
}

/* ── baseball: cream sphere, a soft groove along the figure-8 seam, and red stitch piping on both sides of it ── */
function baseballSeam(THREE, n) { // the classic seam (the tennis-ball curve), unit sphere
  const a = .7, b = .3, c = 2 * Math.sqrt(a * b), pts = [];
  for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2;
    pts.push(new THREE.Vector3(a * Math.cos(t) + b * Math.cos(3 * t), a * Math.sin(t) - b * Math.sin(3 * t), c * Math.sin(2 * t)).normalize()); }
  return pts;
}
function baseball(THREE, { mergeVertices, mergeGeometries }) {
  const seam = baseballSeam(THREE, 360);
  const ball = seamSphere(THREE, mergeVertices, 18, { depth: .025, bulge: .012, puffW: .25 }, v => { // 3,612 vertices
    let m = -1; for (const q of seam) m = Math.max(m, v.dot(q)); const d = Math.acos(Math.min(1, m));
    return { groove: profile(d, .05), dist: d }; });
  // stitches: a tube on each side of the seam that zig-zags outward and pinches thin between stitches, so each side
  // reads as a row of short slanted stitches and the two sides together as the V's of a real seam
  const N = 216, R = 10, STITCHES = 36, OFF = .05, r0 = .034, lift = 1.0; // 2 × 216 × 10 = 4,320 vertices
  const tubes = [-1, 1].map(side => {
    const path = baseballSeam(THREE, N), centres = [];
    const pos = [], gr = [], idx = [];
    for (let i = 0; i < N; i++) {
      const q = path[i], q1 = path[(i + 1) % N], q0 = path[(i + N - 1) % N];
      const T = q1.clone().sub(q0).normalize(), S = new THREE.Vector3().crossVectors(q, T).normalize();
      const ph = (i / N * STITCHES) % 1, bead = Math.sin(Math.PI * ph); // 0 at the pinch, 1 mid-stitch
      const c = q.clone().addScaledVector(S, side * OFF * (.5 + 1.1 * ph)).normalize().multiplyScalar(lift);
      centres.push(c); const nrm = c.clone().normalize(), bin = new THREE.Vector3().crossVectors(T, nrm).normalize();
      const r = r0 * (.2 + .8 * Math.sqrt(bead));
      for (let j = 0; j < R; j++) { const a = j / R * Math.PI * 2;
        const p = c.clone().addScaledVector(nrm, Math.cos(a) * r).addScaledVector(bin, Math.sin(a) * r * 1.15);
        pos.push(p.x, p.y, p.z); gr.push((1 - bead) ** 3); }
    }
    for (let i = 0; i < N; i++) for (let j = 0; j < R; j++) { const i1 = (i + 1) % N, j1 = (j + 1) % R;
      const a = i * R + j, b = i * R + j1, cc = i1 * R + j, d = i1 * R + j1; idx.push(a, cc, b, b, cc, d); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aGroove', new THREE.Float32BufferAttribute(gr, 1));
    g.setIndex(idx);
    // outward check on one vertex
    g.computeVertexNormals(); const nn = g.attributes.normal, P0 = new THREE.Vector3().fromBufferAttribute(g.attributes.position, 0);
    const C0 = centres[0];
    if (new THREE.Vector3().fromBufferAttribute(nn, 0).dot(P0.sub(C0)) < 0) { idx.reverse(); g.setIndex(idx); }
    g.deleteAttribute('normal');
    return g;
  });
  const stitches = mergeGeometries(tubes);
  return [
    { geo: ball, mat: { params: { color: '#f8f2e4', roughness: .32, clearcoat: .7, clearcoatRoughness: .18, sheen: .4, sheenColor: '#ffffff', sheenRoughness: .4 },
      groove: ['#d9b9a6', .45, .08], rim: ['#ffe6d2', .3] } },
    { geo: stitches, mat: { params: { color: '#e8402a', roughness: .32, clearcoat: .7, clearcoatRoughness: .2, sheen: .3, sheenColor: '#ffb4a4', sheenRoughness: .4 },
      groove: ['#9e1c0c', .55, .15], rim: ['#ff9a80', .2] } },
  ];
}

/* ── bat: a lathe along x like the football. Knob, thin handle, long tapering barrel, domed end.
   Toy proportions (a fatter handle and barrel than a real bat) so it reads at landing size. The grip is a deeper butter. ── */
function bat(THREE) {
  const KN = -.935, KX = .065, KR = .12;           // knob: centre, half-thickness, radius
  const HR = .066, BR = .165, BX = .93;             // handle radius, barrel radius, where the end dome starts
  const shaft = x => HR + (BR - HR) * smooth(-.42, .5, x) ** 1.15;
  const r = x => {
    const knob = KR * Math.sqrt(Math.max(0, 1 - ((x - KN) / KX) ** 2));
    const end = x > BX ? Math.sqrt(Math.max(0, 1 - ((x - BX) / (1 - BX)) ** 2)) : 1;
    const s = x < KN ? 0 : shaft(x) * end;
    return smax(knob, s, .03);
  };
  // the profile, resampled evenly by arc length (so the knob and the dome get rings too)
  const S = [], M = 3000; let L = 0;
  for (let i = 0; i <= M; i++) { const x = -1 + 2 * i / M, y = r(x); if (i) L += Math.hypot(x - S[i - 1][0], y - S[i - 1][1]); S.push([x, y, L]); }
  const NU = 96, NV = 44, rings = [], xs = []; // 96 × 44 + 2 = 4,226 vertices
  for (let i = 1; i <= NU; i++) {
    const s = L * i / (NU + 1); let k = 1; while (S[k][2] < s) k++;
    const f = (s - S[k - 1][2]) / (S[k][2] - S[k - 1][2]), x = S[k - 1][0] + f * (S[k][0] - S[k - 1][0]), rr = S[k - 1][1] + f * (S[k][1] - S[k - 1][1]);
    xs.push(x); const ring = [];
    for (let j = 0; j < NV; j++) { const a = j / NV * Math.PI * 2; ring.push([x, rr * Math.cos(a), rr * Math.sin(a)]); }
    rings.push(ring);
  }
  const G0 = -.86, G1 = -.36; // the grip
  const attr = i => { const x = xs[i];
    return { groove: Math.max(profile(Math.abs(x - G0), .03), profile(Math.abs(x - G1), .03)), panel: clamp01(.5 + Math.min(x - G0, G1 - x) / .012) }; };
  const geo = ringMesh(THREE, rings, [-1, 0, 0], [1, 0, 0], attr);
  return [{ geo, mat: {
    params: { color: '#f6c64a', roughness: .26, clearcoat: .9, clearcoatRoughness: .12, sheen: .4, sheenColor: '#fff0b0', sheenRoughness: .4 },
    groove: ['#c98d14', .6, .12], rim: ['#ffe39a', .35], panel: '#eaa62c' } }];
}

/* ── shoes: one function, built from two drawn curves ──
   side:  sole line and upper height along the length (x: heel −1 → toe +1, y up)
   top:   the foot's half-width along the length
   Each station is a puffy rounded section between them (flat-ish sole, round top), closed at heel and toe. */
export const SHOE = {
  sole:  [[-1, -.3], [-.85, -.39], [-.5, -.42], [0, -.42], [.4, -.4], [.65, -.36], [.85, -.3], [.96, -.25], [1, -.22]],  // bottom line (toe spring at the front)
  // top line of the walls: heel tab, a dip at the ankle, up to the throat, then down the vamp to a rounded toe
  upper: [[-1, .02], [-.93, .11], [-.83, .13], [-.62, .03], [-.45, .04], [-.28, .08], [0, .06], [.3, .01], [.6, -.04], [.8, -.08], [.93, -.11], [1, -.14]],
  width: [[-1, .15], [-.8, .23], [-.45, .27], [0, .31], [.3, .345], [.55, .325], [.8, .25], [.93, .16], [1, .09]],
};
export function shoe(THREE, utils, o) {
  const C = o.shape || SHOE; // a shoe can bring its own curves (the spike options below)
  const yb = curve(C.sole), ytRaw = curve(C.upper), wd = curve(C.width);
  const yt = x => ytRaw(x) + (o.collar || 0) * smooth(-.25, -.75, x);
  // end rounding: heel and toe close to a soft point
  const env = x => { const a = x > 0 ? .7 : .78, u = (Math.abs(x) - a) / (1 - a); return u > 0 ? Math.sqrt(Math.max(0, 1 - u * u)) : 1; };
  const soleT = x => o.soleT + (o.plate || 0) * smooth(-.45, .1, x); // sole thickness (darker shade, a slight lip), thicker under the forefoot plate
  // the collar opening: an oval dip in the top
  const OX0 = -.86, OX1 = -.3, OW = .62;   // its extent in x, its half-width as a share of the foot's
  const lace = x => smooth(-.32, -.2, x) * (1 - smooth(.28, .42, x)); // where the lace ridge runs
  const NU = 104, NV = 68, rings = [], meta = [];
  for (let i = 1; i <= NU; i++) {
    const u = i / (NU + 1), x = .5 * (-Math.cos(Math.PI * u)) + .5 * (2 * u - 1); // a little denser at the ends
    const e = env(x), b = yb(x), t = yt(x), h = (t - b) / 2 * Math.max(e, .0), c = (t + b) / 2, w = wd(x) * e;
    const ring = [], rm = [];
    for (let j = 0; j < NV; j++) {
      const a = j / NV * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      // section shape: round on top; below, near-vertical sides and a flat sole, so the sole shows as a band from the side
      const py = sa > 0 ? .62 : .25, px = sa > 0 ? .55 : .3;
      let z = w * Math.sign(ca) * Math.abs(ca) ** px, y = c + h * Math.sign(sa) * Math.abs(sa) ** py;
      const zn = w > 1e-6 ? z / w : 0;    // -1..1 across the foot
      let groove = 0, panel = 0;
      // sole: everything below the sole line + thickness, pushed out a hair (a lip), with a soft groove on the edge
      const SOLE = soleT(x), sl = b * e + c * (1 - e) + SOLE * e;
      panel = clamp01(.5 + (sl - y) / .018);
      groove = profile(Math.abs(y - sl), .022) * .9 * e;
      z *= 1 + .035 * smooth(sl + .012, sl - .012, y) * (sa < 0 ? 1 : 0); // the sole: a small ledge, a touch wider than the upper
      // top surface only
      if (sa > 0) {
        // the opening: an oval dip, dark inside
        const ox = (x - (OX0 + OX1) / 2) / ((OX1 - OX0) / 2), oz = zn / OW, od = Math.hypot(ox, oz);
        if (od < 1.15) { const k = 1 - smooth(.7, 1.1, od); y -= k * (h * 1.1) * sa ** 2; groove = Math.max(groove, smooth(1.0, .8, od)); }
        // the rim of the opening, a soft roll
        y += .018 * profile(Math.abs(od - 1.1), .22) * sa;
        // the lace ridge: one soft raised bead down the middle of the vamp, with soft grooves along its sides
        const lw = .2, L = lace(x);
        if (L > 0) { y += .042 * L * profile(Math.abs(zn), lw) * sa; groove = Math.max(groove, .55 * L * profile(Math.abs(Math.abs(zn) - lw * .95), .07)); }
      }
      ring.push([x, y, z]); rm.push({ groove: Math.min(1, groove), panel });
    }
    rings.push(ring); meta.push(rm);
  }
  const tipA = [-1, (yb(-1) + yt(-1)) / 2, 0], tipB = [1, (yb(1) + yt(1)) / 2, 0];
  const body = ringMesh(THREE, rings, tipA, tipB, (i, j) => meta[i][j], [{ groove: 0, panel: .5 }, { groove: 0, panel: .5 }]);

  // what sticks out under the sole (pins or studs): small lathes on the sole line
  const lathePeg = (pts, segs) => {
    const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), segs);
    g.deleteAttribute('normal'); g.deleteAttribute('uv');
    const m = utils.mergeVertices(g, 1e-5); m.setAttribute('aGroove', new THREE.BufferAttribute(new Float32Array(m.attributes.position.count), 1)); return m;
  };
  const pegs = [];
  for (const [px, pzf] of o.pegs.at) {
    // the sole's underside at this point of the section, plus a little embed so the peg grows out of it
    const e = env(px), c = (yb(px) + yt(px)) / 2, h = (yt(px) - yb(px)) / 2 * e, ca = Math.abs(pzf) ** (1 / .3);
    const y0 = c - h * Math.sqrt(1 - ca * ca) ** .25 + .012, z0 = pzf * wd(px) * e;
    const g = lathePeg(o.pegs.profile, o.pegs.segs);
    g.rotateX(Math.PI); // point down
    g.translate(px, y0, z0); pegs.push(g);
  }
  const out = [
    { geo: body, mat: o.mat },
    { geo: utils.mergeGeometries(pegs), mat: o.pegMat },
  ];
  // laces (the spike options): short white bars across the vamp, sitting on the top line, the detail that reads "shoe"
  if (o.laces) {
    const bars = o.laces.at.map(x => {
      const half = wd(x) * env(x) * o.laces.span, r = o.laces.r, y = yt(x) + .042 * lace(x) + r * .1; // seated on the shoe, not floating
      const g = lathe(THREE, [[-half, 0], [-half, r * .7], [-half + r * .3, r], [half - r * .3, r], [half, r * .7], [half, 0]], 14, 16, () => ({ groove: 0, panel: 0 }));
      const P = g.attributes.position; // the bar was built along x: turn it to run across the foot (z), then put it on top
      for (let i = 0; i < P.count; i++) { const a = P.getX(i), b = P.getY(i), c = P.getZ(i); P.setXYZ(i, x + c, y + b, a); }
      return g;
    });
    out.push({ geo: utils.mergeGeometries(bars), mat: o.laceMat || { params: { color: '#ffffff', roughness: .3, clearcoat: .8, clearcoatRoughness: .2, sheen: .3, sheenColor: '#ffffff' }, groove: ['#000000', 0, 0], rim: ['#ffffff', .15] } });
  }
  return out;
}

const SPIKE = {
  soleT: .085, plate: .03, collar: 0,
  pegs: { // 7 short silver pins under the forefoot plate: 4 on the outer edge, 3 on the inner
    segs: 10, profile: [[0, -.004], [.04, 0], [.04, .014], [.027, .026], [.019, .034], [.013, .095], [.004, .11], [0, .111]],
    at: [[.12, .55], [.36, .62], [.58, .6], [.78, .5], [.24, -.55], [.47, -.6], [.68, -.52]] },
  mat: { params: { color: '#ff5a1f', roughness: .28, clearcoat: .8, clearcoatRoughness: .15, sheen: .5, sheenColor: '#ffc0a0', sheenRoughness: .4 },
    groove: ['#a82a05', .7, .22], rim: ['#ffb08a', .35], panel: '#b8300a' },
  pegMat: { params: { color: '#d6dae0', metalness: .9, roughness: .25, clearcoat: .3, clearcoatRoughness: .2 }, groove: ['#000000', 0, 0], rim: ['#ffffff', .12] },
};

/* ═══ spike options (2026-12-24): the current spike read as a slipper. Three shoes and a baton to choose from,
   shown on items.html?set=shoes. Every shoe gets a white sole (the panel), which is what makes a shoe read at a glance ═══ */
const PINS = { segs: 10, profile: [[0, -.004], [.045, 0], [.045, .016], [.03, .03], [.021, .04], [.014, .11], [.004, .13], [0, .131]],
  at: [[.1, .55], [.32, .62], [.54, .6], [.75, .5], [.22, -.55], [.44, -.6], [.65, -.52]] };
const SILVER = { params: { color: '#d6dae0', metalness: .9, roughness: .25, clearcoat: .3, clearcoatRoughness: .2 }, groove: ['#000000', 0, 0], rim: ['#ffffff', .12] };
const upperMat = (color, sheen, groove, rim) => ({ params: { color, roughness: .26, clearcoat: .85, clearcoatRoughness: .14, sheen: .5, sheenColor: sheen, sheenRoughness: .4 },
  groove: [groove, .65, .2], rim: [rim, .35], panel: '#f6f5f0' });
export const SPIKE_OPTIONS = {
  // A: a sleek sprint spike. Taller heel and ankle, a real toe spring, a white sole, longer pins
  sprint: { label: 'A · Sprint spike', scale: 1.15, turn: [.3, -.42, 0], build: (T, u) => shoe(T, u, {
    shape: { sole: [[-1, -.27], [-.85, -.36], [-.5, -.39], [0, -.4], [.4, -.38], [.7, -.31], [.9, -.2], [1, -.12]],
             upper: [[-1, .08], [-.92, .22], [-.8, .24], [-.62, .11], [-.45, .11], [-.25, .15], [0, .11], [.3, .03], [.6, -.05], [.85, -.1], [1, -.12]],
             width: SHOE.width },
    soleT: .1, plate: .02, pegs: PINS, laces: { at: [-.2, -.08, .04, .16, .28], span: .5, r: .03 }, mat: upperMat('#ff5a1f', '#ffc0a0', '#a82a05', '#ffb08a'), pegMat: SILVER }) },
  // B: a puffy toy sneaker with pins: tall and round, a thick white sole. Reads as "shoe" from anywhere
  puffy: { label: 'B · Puffy toy spike', scale: 1.1, turn: [.3, -.5, 0], build: (T, u) => shoe(T, u, {
    shape: { sole: [[-1, -.36], [-.8, -.46], [-.4, -.48], [0, -.48], [.4, -.47], [.75, -.43], [.95, -.35], [1, -.28]],
             upper: [[-1, .12], [-.9, .34], [-.78, .38], [-.6, .2], [-.45, .21], [-.2, .25], [.1, .19], [.4, .09], [.7, .01], [.9, -.08], [1, -.18]],
             width: [[-1, .2], [-.8, .3], [-.45, .33], [0, .36], [.35, .4], [.6, .39], [.85, .32], [.97, .2], [1, .12]] },
    soleT: .17, plate: 0, laces: { at: [-.18, -.05, .08, .21], span: .5, r: .038 }, pegs: { ...PINS, at: [[.15, .55], [.45, .6], [.72, .45], [.3, -.55], [.6, -.5]] },
    mat: upperMat('#3d6cf5', '#b9caff', '#1f3fae', '#9fb6ff'), pegMat: SILVER }) },
  // C: option A seen straight from the side, in volt yellow: the clearest silhouette (heel, opening, toe spring, pins)
  side: { label: 'C · Spike, side view', scale: 1.15, turn: [.06, 0, 0], build: (T, u) => shoe(T, u, {
    shape: { sole: [[-1, -.27], [-.85, -.36], [-.5, -.39], [0, -.4], [.4, -.38], [.7, -.31], [.9, -.2], [1, -.12]],
             upper: [[-1, .08], [-.92, .22], [-.8, .24], [-.62, .11], [-.45, .11], [-.25, .15], [0, .11], [.3, .03], [.6, -.05], [.85, -.1], [1, -.12]],
             width: SHOE.width },
    soleT: .1, plate: .02, pegs: PINS, laces: { at: [-.2, -.08, .04, .16, .28], span: .5, r: .03 }, mat: upperMat('#d7f23a', '#f6ffb0', '#7f9a00', '#f2ff9a'), pegMat: SILVER }) },
  // D: not a shoe: a relay baton, track's other icon. A glossy tube with white grip bands
  baton: { label: 'D · Relay baton (instead of a shoe)', scale: 1.3, turn: [.5, -.3, .35], build: T => {
    const geo = lathe(T, [[-1, 0], [-1, .13], [-.985, .16], [-.96, .17], [.96, .17], [.985, .16], [1, .13], [1, 0]], 60, 48, x => ({
      groove: Math.max(profile(Math.abs(Math.abs(x) - .62), .02), profile(Math.abs(Math.abs(x) - .78), .02)),
      panel: clamp01(.5 + Math.min(Math.abs(x) - .62, .78 - Math.abs(x)) / .01) }));
    return [{ geo, mat: { params: { color: '#ff3d7f', roughness: .24, clearcoat: .9, clearcoatRoughness: .12, sheen: .4, sheenColor: '#ffc0d6', sheenRoughness: .4 },
      groove: ['#b0124a', .6, .12], rim: ['#ffa0c0', .35], panel: '#fbfbf7' } }]; } },
};

/* ═══ more gear (2026-12-22): volleyball, tennis ball, hockey puck, traffic cone, stopwatch ═══ */

/* a lathe along x: a drawn cross-section [[x, r], ...] from one pole (r 0) round to the other (r 0), resampled by
   arc length into NU rings of NV points, so flat ends (a puck's face, a dial) get rings of their own and can carry
   patterns. attr(x, r, angle, u) → { groove, panel }, u = 0..1 along the outline */
function lathe(THREE, prof, NU, NV, attr) {
  const S = [[prof[0][0], prof[0][1], 0]]; let L = 0;
  for (let i = 1; i < prof.length; i++) { L += Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]); S.push([prof[i][0], prof[i][1], L]); }
  const rings = [], meta = [];
  for (let i = 1; i <= NU; i++) {
    const s = L * i / (NU + 1); let k = 1; while (S[k][2] < s) k++;
    const f = (s - S[k - 1][2]) / ((S[k][2] - S[k - 1][2]) || 1), x = S[k - 1][0] + f * (S[k][0] - S[k - 1][0]), r = S[k - 1][1] + f * (S[k][1] - S[k - 1][1]);
    const ring = []; for (let j = 0; j < NV; j++) { const a = j / NV * Math.PI * 2; ring.push([x, r * Math.cos(a), r * Math.sin(a)]); }
    rings.push(ring); meta.push([x, r, s / L]);
  }
  const at = (i, j) => attr(meta[i][0], meta[i][1], j / NV * Math.PI * 2, meta[i][2]);
  const ends = [attr(prof[0][0], 0, 0, 0), attr(prof[prof.length - 1][0], 0, 0, 1)];
  return ringMesh(THREE, rings, [prof[0][0], 0, 0], [prof[prof.length - 1][0], 0, 0], (i, j) => { const a = at(i, j); return { groove: a.groove || 0, panel: a.panel || 0 }; },
    ends.map(a => ({ groove: a.groove || 0, panel: a.panel || 0 })));
}
/* a rounded slab's outline for lathe: radius R, half-thickness H, edge roundness e */
function roundedSlab(R, H, e, n = 12) { // back centre → back face → rounded edge → side → rounded edge → front face → front centre
  const p = [[-H, 0]];
  for (let i = 0; i <= n; i++) { const t = Math.PI - i / n * Math.PI / 2; p.push([-H + e + e * Math.cos(t), R - e + e * Math.sin(t)]); } // (−H, R−e) → (−H+e, R)
  for (let i = 0; i <= n; i++) { const t = Math.PI / 2 - i / n * Math.PI / 2; p.push([H - e + e * Math.cos(t), R - e + e * Math.sin(t)]); }  // (H−e, R) → (H, R−e)
  p.push([H, 0]);
  return p;
}

/* ── volleyball: a cube's six faces pushed onto the sphere, three strips on each, the strips turning from face to
   face as on a real ball. Butter yellow with blue middle strips ── */
function volleyball(THREE, { mergeVertices }) {
  const fn = v => {
    const c = [v.x, v.y, v.z], ab = c.map(Math.abs), a = ab.indexOf(Math.max(...ab)), m = ab[a];
    const others = [0, 1, 2].filter(k => k !== a), dFace = (m - Math.max(ab[others[0]], ab[others[1]])) * 1.15; // to the face's edge
    const s = c[(a + 1) % 3] / m;                                                          // across the strips, −1..1
    const dStrip = Math.abs(Math.abs(s) - 1 / 3) * m * .9;
    const d = Math.min(dFace, dStrip);
    return { groove: profile(d, .045), panel: clamp01(.5 + (1 / 3 - Math.abs(s)) * m / .02), dist: d };
  };
  const geo = seamSphere(THREE, mergeVertices, 26, { depth: .035, bulge: .02, puffW: .12 }, fn);
  return [{ geo, mat: {
    params: { color: '#ffd23f', roughness: .28, clearcoat: .8, clearcoatRoughness: .15, sheen: .4, sheenColor: '#fff4c0', sheenRoughness: .4 },
    groove: ['#c79400', .5, .12], rim: ['#fff0a0', .3], panel: '#3d6cf5' } }];
}

/* ── tennis ball: optic yellow felt (fine micro-bumps) and the white rubber seam (the baseball's curve) ── */
function tennis(THREE, { mergeVertices }) {
  const seam = baseballSeam(THREE, 360);
  const geo = seamSphere(THREE, mergeVertices, 22, { depth: .02, bulge: .01, puffW: .2 }, v => {
    let m = -1; for (const q of seam) m = Math.max(m, v.dot(q)); const d = Math.acos(Math.min(1, m));
    return { groove: profile(d, .045), panel: clamp01(.5 + (.028 - d) / .008), dist: d }; });
  return [{ geo, mat: {
    params: { color: '#d8ef3c', roughness: .55, clearcoat: .35, clearcoatRoughness: .4, sheen: 1, sheenColor: '#f6ffb0', sheenRoughness: .6 },
    groove: ['#a3b81a', .4, .08], rim: ['#f2ff9a', .3], micro: [1, 70, .2], panel: '#fbfbf2' } }];
}

/* ── hockey puck: a rounded black disc, seen a little from above, with a knurled band round its side ── */
function puck(THREE) {
  const R = 1, H = .34, e = .07;
  const geo = lathe(THREE, roundedSlab(R, H, e), 70, 72, (x, r) => {
    const side = r > R - .02 && Math.abs(x) < H - e;
    return { groove: side ? .5 * profile(Math.abs(x), H * .55) : 0,                        // a soft knurled band round the side
             panel: Math.abs(x) > H - .01 ? clamp01(.5 + (r - .62) / .02) : 0 };            // a faint ring printed on each face
  });
  return [{ geo, mat: {
    params: { color: '#2b2c33', roughness: .3, clearcoat: .9, clearcoatRoughness: .12, sheen: .3, sheenColor: '#8890a8', sheenRoughness: .4 },
    groove: ['#0c0c10', .6, .1], rim: ['#7d86a6', .35], panel: '#3a3c46' } }];
}

/* ── traffic cone: an orange cone with a white reflective band, on a round foot ── */
function cone(THREE, { mergeGeometries }) {
  const body = lathe(THREE, [[-.86, 0], [-.86, .62], [-.8, .6], [.82, .13], [.9, .1], [.96, .06], [1, 0]], 90, 64, (x, r) => ({
    groove: Math.max(profile(Math.abs(x - .08), .035), profile(Math.abs(x - .42), .035)) * (r > .05 ? 1 : 0),
    panel: clamp01(.5 + Math.min(x - .08, .42 - x) / .012) }));
  const foot = lathe(THREE, roundedSlab(.92, .07, .045).map(([x, r]) => [x - .93, r]), 40, 64, () => ({ groove: 0, panel: 0 }));
  return [
    { geo: body, mat: { params: { color: '#ff6a1f', roughness: .26, clearcoat: .9, clearcoatRoughness: .12, sheen: .4, sheenColor: '#ffc09a', sheenRoughness: .4 },
      groove: ['#c84206', .55, .12], rim: ['#ffb68a', .35], panel: '#fbfbf7' } },
    { geo: foot, mat: { params: { color: '#e5520f', roughness: .3, clearcoat: .8, clearcoatRoughness: .15, sheen: .3, sheenColor: '#ffb08a', sheenRoughness: .4 },
      groove: ['#a33a06', .5, .1], rim: ['#ffa070', .3] } },
  ];
}

/* ── stopwatch: a puffy teal case, a white dial with twelve ticks and two hands, a crown and button on top ── */
function stopwatch(THREE, { mergeGeometries }) {
  const R = 1, H = .3;
  const body = lathe(THREE, roundedSlab(R, H, .2), 90, 96, (x, r, a) => {
    if (x < H - .02) return { groove: 0, panel: 0 };                   // back and side: plain case
    const face = clamp01(.5 + (.78 - r) / .015);                       // the dial
    const ring = profile(Math.abs(r - .8), .03);
    const at = k => { let d = Math.abs(((a - k) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI); return d; };
    let tick = 0; for (let k = 0; k < 12; k++) tick = Math.max(tick, profile(at(k * Math.PI / 6) * r, .025) * (r > .6 && r < .74 ? 1 : 0));
    const hand = Math.max(profile(at(Math.PI / 2) * r, .03) * (r < .6 ? 1 : 0), profile(at(-Math.PI / 6) * r, .03) * (r < .42 ? 1 : 0));
    return { groove: Math.max(ring, tick, hand), panel: face };
  });
  // the crown: a short stem and a round button on the case's top (built along x, then stood up along y)
  const up = g => { const p = g.attributes.position; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); p.setXYZ(i, z, x, y); } return g; };
  const stem = up(lathe(THREE, [[.9, 0], [.9, .13], [1.12, .13], [1.12, 0]], 16, 32, () => ({ groove: 0, panel: 0 })));
  const button = up(lathe(THREE, roundedSlab(.2, .08, .06).map(([x, r]) => [x + 1.2, r]), 24, 40, () => ({ groove: 0, panel: 0 })));
  const crown = mergeGeometries([stem, button]);
  return [
    { geo: body, mat: { params: { color: '#1fb5a5', roughness: .26, clearcoat: .9, clearcoatRoughness: .12, sheen: .4, sheenColor: '#b5fff3', sheenRoughness: .4 },
      groove: ['#16485a', .75, .1], rim: ['#9ff5e8', .35], panel: '#fbfbf7' } },
    { geo: crown, mat: { params: { color: '#d6dae0', metalness: .9, roughness: .25, clearcoat: .3, clearcoatRoughness: .2 }, groove: ['#000000', 0, 0], rim: ['#ffffff', .12] } },
  ];
}

/* vertex counts, all parts together (budget 8,000): soccer 7,292 · baseball 7,932 · bat 4,226 · spike 7,508 */
export const ITEMS = {
  soccer:   { scale: .95, turn: [.35, -.4, .1], build: soccer },                 // 7,292 vertices
  baseball: { scale: .55, turn: [.5, -.6, .2], build: baseball },               // 3,612 ball + 4,320 stitches = 7,932
  bat:      { scale: 1.6, turn: [.6, -.32, 0], build: bat },                     // 4,226 vertices
  // the running spike: option C since 2026-12-24 (volt yellow, white sole and laces, seen from the side). The first one
  // (orange, no laces: "the slipper") is kept as spikeOld, out of the rotation
  get spike(){ return SPIKE_OPTIONS.side; },
  spikeOld: { scale: 1.15, turn: [.38, -.4, 0], build: (T, u) => shoe(T, u, SPIKE) }, // body 104 × 68 + 2 = 7,074, pins 7 × 62 = 434: 7,508
  // more gear (2026-12-22). Lathed pieces are built along x; turn stands them up (z ¼ turn) and tips them to the viewer
  volleyball: { scale: .95, turn: [.4, -.5, .2], build: volleyball },
  tennis:     { scale: .45, turn: [.5, .35, .1], build: tennis },
  puck:       { scale: .55, turn: [.28, 0, Math.PI / 2], build: puck },
  cone:       { scale: 1.05, turn: [.22, 0, Math.PI / 2], build: cone },
  stopwatch:  { scale: .62, turn: [.18, -Math.PI / 2 + .3, 0], build: stopwatch },
};
