/* ═══════════════════════════════════════════════════════════════════════════
   The glossy candy look for the landing (?look=candy), loaded only for that look.

   The equipment is real 3D (three.js): the glossy candy football and basketball from
   clay.html, style 1. The jelly engine still runs the physics. Every frame, each
   object's surface is bent to follow its particles:
     1. the best-fit linear map from the shape's rest layout to its particles (the same
        fit as the "real" look) carries the turn, the squash and the stretch;
     2. what's left over for each particle (a local dent or bulge) is spread over the
        nearby surface with smooth weights;
     3. depth swells when the outline is squashed (the area lost goes into thickness),
        and normals are recomputed, so highlights stretch and slide as it squishes.
   The lights never move: the key light stays upper left while the balls turn under it.
   ═══════════════════════════════════════════════════════════════════════════ */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeVertices, mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/* style 1, "Glossy candy" (clay.html) */
const LOOK = {
  basketball: { geo: { depth: .075, w: .1, bulge: .025, puffW: .3 },
    mat: { color: '#ff7a2e', roughness: .3, clearcoat: .7, clearcoatRoughness: .18, sheen: .5, sheenColor: '#ffc89a', sheenRoughness: .4 },
    groove: ['#d94a10', .55, .1], micro: [1, 55, .14], rim: ['#ffb27a', .35], turn: [.45, -.5, .12] },
  football: { geo: { depth: .06, w: .075, bulge: .05, puffW: .28 },
    mat: { color: '#3d6cf5', roughness: .28, clearcoat: .8, clearcoatRoughness: .15, sheen: .5, sheenColor: '#a9c2ff', sheenRoughness: .4 },
    groove: ['#2442c4', .5, .1], rim: ['#8fb0ff', .35], stripe: '#ffffff', turn: [1.2, 0, 0], scale: 1.14, // 28 cm long vs the basketball's 24
    lace: { color: '#ffffff', roughness: .3, clearcoat: .8, clearcoatRoughness: .2, sheen: .3, sheenColor: '#ffffff' } },
};
export const KINDS = Object.keys(LOOK);

/* ── material: clay.html's shader patch, trimmed to grooves, stripes, micro-texture and rim glow.
   Patterns are read from aRest (the undeformed surface), so they stay put on the ball as it squishes ── */
const NOISE = `
vec3 h33(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p, p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
float cell1(vec3 p){ vec3 i=floor(p), f=fract(p); float d=9.0;
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) for(int z=-1;z<=1;z++){
    vec3 o=vec3(float(x),float(y),float(z)); vec3 r=o+0.15+0.7*h33(i+o)-f; d=min(d,dot(r,r)); }
  return sqrt(d); }
float microH(vec3 p){ float c = cell1(p*uMicroFreq); return 1.0 - min(c*c*1.6, 1.0); }`;
function candyMaterial(params, o = {}) {
  const defines = {};
  if (o.micro) defines.MICRO = 1;
  if (o.stripe) defines.STRIPES = 1;
  const u = {
    uGrooveColor: { value: new THREE.Color(o.groove?.[0] || '#000') }, uGrooveMix: { value: o.groove?.[1] || 0 }, uGrooveAO: { value: o.groove?.[2] || 0 },
    uStripe: { value: new THREE.Vector2(.6, .7) }, uStripeColor: { value: new THREE.Color(o.stripe || '#fff') },
    uMicroFreq: { value: o.micro?.[1] || 1 }, uMicroAmp: { value: o.micro?.[2] || 0 },
    uGlowColor: { value: new THREE.Color(o.rim?.[0] || '#000') }, uRim: { value: o.rim?.[1] || 0 },
  };
  const m = new THREE.MeshPhysicalMaterial(params);
  m.defines = { ...m.defines, ...defines };
  m.customProgramCacheKey = () => 'candy' + JSON.stringify(defines);
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aGroove; attribute vec3 aRest; varying float vGroove; varying vec3 vRest;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vGroove = aGroove; vRest = aRest;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vGroove; varying vec3 vRest;
        uniform vec3 uGrooveColor; uniform float uGrooveMix; uniform float uGrooveAO;
        uniform vec2 uStripe; uniform vec3 uStripeColor; uniform float uMicroFreq; uniform float uMicroAmp;
        uniform vec3 uGlowColor; uniform float uRim;
        ${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb, uGrooveColor, clamp(vGroove, 0.0, 1.0) * uGrooveMix);
        #ifdef STRIPES
        { float ax = abs(vRest.x); float aa = fwidth(ax) + .002;
          float sm = smoothstep(uStripe.x - aa, uStripe.x + aa, ax) - smoothstep(uStripe.y - aa, uStripe.y + aa, ax);
          diffuseColor.rgb = mix(diffuseColor.rgb, uStripeColor, sm); }
        #endif
        diffuseColor.rgb *= 1.0 - uGrooveAO * vGroove;`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        #ifdef MICRO
        { float e = 0.15 / uMicroFreq; float h0 = microH(vRest);
          vec3 g = vec3(microH(vRest + vec3(e,0,0)) - h0, microH(vRest + vec3(0,e,0)) - h0, microH(vRest + vec3(0,0,e)) - h0) / (e * uMicroFreq);
          g *= uMicroAmp * (1.0 - 0.6 * vGroove);
          vec3 gv = g; gv -= dot(gv, normal) * normal; normal = normalize(normal - gv); }
        #endif`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        { float rim = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.5); totalEmissiveRadiance += uGlowColor * rim * uRim; }`);
  };
  return m;
}

/* ── geometry (clay.html's, at a lighter detail: these are bent on the CPU every frame) ── */
const TH0 = .86, TA = .24;
function ballSeamDist(x, y, z) {
  const d1 = Math.abs(Math.asin(Math.max(-1, Math.min(1, y)))), d2 = Math.abs(Math.asin(Math.max(-1, Math.min(1, x))));
  const th = Math.acos(Math.min(1, Math.abs(x))), ph = Math.atan2(z, y);
  return Math.min(d1, d2, Math.abs(th - (TH0 + TA * Math.cos(2 * ph))));
}
function ballGeo(o, detail) {
  let g = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
  const p = g.attributes.position, n = p.count, gr = new Float32Array(n), v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(p, i).normalize();
    const d = ballSeamDist(v.x, v.y, v.z), s = d / o.w, groove = s < 1 ? (1 - s * s) ** 2 : 0;
    const lump = .004 * Math.sin(v.x * 7.1 + v.y * 3.3) * Math.sin(v.z * 5.7 - v.y * 2.1);
    const r = 1 + o.bulge * smooth(0, o.puffW, d) - o.depth * groove + lump;
    p.setXYZ(i, v.x * r, v.y * r, v.z * r); gr[i] = groove;
  }
  g.setAttribute('aGroove', new THREE.BufferAttribute(gr, 1));
  return g;
}
const FH = 1.17, FR = .72;
const footR = t => FR * Math.pow(Math.max(0, 1 - t * t), .8);
function footSurfR(t, phi, o) {
  const r0 = footR(t), q = Math.PI / 2, dphi = Math.abs(((phi % q) + q + q / 2) % q - q / 2);
  const arc = dphi * Math.max(r0, .05), fade = 1 - smooth(.8, .97, Math.abs(t));
  const s = arc / o.w, groove = (s < 1 ? (1 - s * s) ** 2 : 0) * fade;
  const puff = o.bulge * smooth(0, o.puffW, arc) * (1 - smooth(.6, 1, Math.abs(t)));
  return { r: Math.max(0, r0 + puff - o.depth * groove), groove };
}
function footGeo(o, NU, NV) {
  const pos = [], gr = [], idx = [];
  pos.push(-FH, 0, 0); gr.push(0);
  for (let i = 1; i < NU; i++) { const t = -Math.cos(Math.PI * i / NU);
    for (let j = 0; j < NV; j++) { const phi = j / NV * Math.PI * 2, s = footSurfR(t, phi, o); pos.push(FH * t, s.r * Math.cos(phi), s.r * Math.sin(phi)); gr.push(s.groove); } }
  pos.push(FH, 0, 0); gr.push(0);
  const ring = i => 1 + (i - 1) * NV, last = 1 + (NU - 1) * NV;
  for (let j = 0; j < NV; j++) { const j1 = (j + 1) % NV; idx.push(0, ring(1) + j1, ring(1) + j); }
  for (let i = 1; i < NU - 1; i++) for (let j = 0; j < NV; j++) { const j1 = (j + 1) % NV, a = ring(i) + j, b = ring(i) + j1, c = ring(i + 1) + j, d = ring(i + 1) + j1; idx.push(a, b, c, b, d, c); }
  for (let j = 0; j < NV; j++) { const j1 = (j + 1) % NV; idx.push(last, ring(NU - 1) + j, ring(NU - 1) + j1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aGroove', new THREE.Float32BufferAttribute(gr, 1));
  g.setIndex(idx); g.computeVertexNormals();
  const nn = g.attributes.normal, k = ring(NU / 2);
  if (nn.getY(k) * pos[k * 3 + 1] + nn.getZ(k) * pos[k * 3 + 2] < 0) { idx.reverse(); g.setIndex(idx); }
  return g;
}
function bentCapsule(rad, len, map) {
  let g = new THREE.CapsuleGeometry(rad, len, 6, 12);
  g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const [x, y, z] = map(p.getX(i), p.getY(i), p.getZ(i)); p.setXYZ(i, x, y, z); }
  g.setAttribute('aGroove', new THREE.BufferAttribute(new Float32Array(p.count), 1));
  return g;
}
function laceGeo(o, lr = .048) {
  const parts = [], lift = lr * .55;
  const at = (x, phi, up) => { const r = footSurfR(x / FH, phi, o).r + lift + up; return [x, r * Math.cos(phi), r * Math.sin(phi)]; };
  parts.push(bentCapsule(lr * .6, .78, (cx, cy, cz) => { const x = cy, r0 = footR(x / FH); return at(x, cx / r0, cz - lr * .25); }));
  for (let k = 0; k < 7; k++) { const x0 = (k / 6 - .5) * .7, r0 = footR(x0 / FH); parts.push(bentCapsule(lr, .2, (cx, cy, cz) => at(x0 + cx, cy / r0, cz))); }
  return mergeGeometries(parts);
}

/* each kind: its parts (geometry + material) with the rest surface in the shape's own units:
   x right, y down (as on screen), z toward the viewer, sized so the outline matches the collider */
function model(kind) {
  const L = LOOK[kind];
  const parts = kind === 'basketball'
    ? [{ geo: ballGeo(L.geo, 34), mat: candyMaterial(L.mat, L) }]
    : [{ geo: footGeo(L.geo, 120, 96), mat: candyMaterial(L.mat, L) },
       { geo: laceGeo(L.geo), mat: candyMaterial(L.lace, { rim: ['#ffffff', .15] }) }];
  const turn = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...L.turn));
  let hx = 0, hy = 0;
  for (const p of parts) {
    const pos = p.geo.attributes.position;
    p.geo.setAttribute('aRest', pos.clone()); // the pattern coordinates: never bent
    p.turned = pos.clone().applyMatrix4(turn); // the pose it's seen in
    for (let i = 0; i < pos.count; i++) { hx = Math.max(hx, Math.abs(p.turned.getX(i))); hy = Math.max(hy, Math.abs(p.turned.getY(i))); }
  }
  return { kind, parts, hx, hy };
}

export async function create({ canvas }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.VSMShadowMap;
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), .04).texture;
  scene.environmentIntensity = 1;
  const cam = new THREE.OrthographicCamera(0, 1, 0, -1, -4000, 4000); cam.position.z = 2000;
  const key = new THREE.DirectionalLight('#fff3e6', 2.3); // upper left, in front: the highlight lives here and stays here
  key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 14; key.shadow.blurSamples = 16; key.shadow.bias = -.0004;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight('#ffffff', .5); rim.position.set(.6, -.3, -.6); scene.add(rim);
  const catcher = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ color: '#5a3a5a', opacity: .17 }));
  catcher.receiveShadow = true; scene.add(catcher);

  const models = Object.fromEntries(KINDS.map(k => [k, model(k)]));
  const inst = new Map(); // glyph → its meshes and binding
  let W = 0, H = 0;

  function size(w, h, ratio){
    if (w === W && h === H && renderer.getPixelRatio() === ratio) return;
    W = w; H = h; renderer.setPixelRatio(ratio); renderer.setSize(w, h, false);
    Object.assign(cam, { left: 0, right: w, top: 0, bottom: -h }); cam.updateProjectionMatrix();
    const s = Math.max(w, h);
    key.target.position.set(w / 2, -h / 2, 0);
    key.position.set(w / 2 - .32 * 2000, -h / 2 + .55 * 2000, 2000); // light from upper left, mostly from the front
    Object.assign(key.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 10, far: 5000 }); key.shadow.camera.updateProjectionMatrix();
    catcher.scale.set(w * 3, h * 3, 1); catcher.position.set(w / 2, -h / 2, 0);
  }

  function bind(g){
    const M = models[g.char]; if (!M) return null;
    // the collider's outline in the shape's units (its points are normalised to the longest side; plus the stroke radius)
    const rad = g.radius / g.w; let cx = 0, cy = 0;
    for (const s of g.info.strokes) for (const p of s.points) { cx = Math.max(cx, Math.abs(p.x)); cy = Math.max(cy, Math.abs(p.y)); }
    const sx = (cx + rad) / M.hx * .97, sy = (cy + rad) / M.hy * .97, sz = Math.sqrt(sx * sy);
    // particles at rest, in the shape's units (undo the starting angle and size)
    const co = Math.cos(-g.angle), si = Math.sin(-g.angle);
    const nodes = g.nodes.map(n => ({ x: (n.ox * co - n.oy * si) / g.w, y: (n.ox * si + n.oy * co) / g.w }));
    const K = Math.min(5, nodes.length), SIG = .16;
    const parts = M.parts.map(p => {
      const geo = p.geo.clone(), n = p.turned.count, rest = new Float32Array(n * 3), wi = new Uint16Array(n * K), ww = new Float32Array(n * K);
      for (let i = 0; i < n; i++) {
        const x = p.turned.getX(i) * sx, y = -p.turned.getY(i) * sy, z = p.turned.getZ(i) * sz;
        rest[i * 3] = x; rest[i * 3 + 1] = y; rest[i * 3 + 2] = z;
        const d = nodes.map((q, j) => [((q.x - x) ** 2 + (q.y - y) ** 2), j]).sort((a, b) => a[0] - b[0]).slice(0, K);
        let sum = 0; for (const [d2] of d) sum += Math.exp(-d2 / (SIG * SIG)) + 1e-6;
        d.forEach(([d2, j], k) => { wi[i * K + k] = j; ww[i * K + k] = (Math.exp(-d2 / (SIG * SIG)) + 1e-6) / sum; });
      }
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
      const mesh = new THREE.Mesh(geo, p.mat); mesh.castShadow = true; mesh.frustumCulled = false; scene.add(mesh);
      return { mesh, rest, wi, ww, n };
    });
    return { parts, K, rx: new Float32Array(g.nodes.length), ry: new Float32Array(g.nodes.length), key: NaN };
  }

  function bend(g, b, layer){
    const nodes = g.nodes, n = nodes.length, X = o => o._animX ?? o.x, Y = o => o._animY ?? o.y;
    let fp = layer; for (const o of nodes) fp += X(o) * 1.37 + Y(o) * 2.11; fp += g.w;
    if (fp === b.key) return; b.key = fp; // nothing moved
    // best-fit linear map A from the rest layout to the particles now (as drawReal does)
    let mx = 0, my = 0; for (const o of nodes) { mx += o.ox; my += o.oy; } mx /= n; my /= n;
    let qxx = 0, qxy = 0, qyy = 0, pxx = 0, pxy = 0, pyx = 0, pyy = 0;
    for (const o of nodes) { const qx = o.ox - mx, qy = o.oy - my, px = X(o) - g.cx, py = Y(o) - g.cy;
      qxx += qx * qx; qxy += qx * qy; qyy += qy * qy; pxx += px * qx; pxy += px * qy; pyx += py * qx; pyy += py * qy; }
    const det = qxx * qyy - qxy * qxy; if (Math.abs(det) < 1e-9) return;
    const a = (pxx * qyy - pxy * qxy) / det, bb = (pxy * qxx - pxx * qxy) / det, c = (pyx * qyy - pyy * qxy) / det, d = (pyy * qxx - pyx * qxy) / det;
    // M = A·R(angle)·w maps the shape's units to pixels; (tx, ty) is where its origin lands
    const co = Math.cos(g.angle), si = Math.sin(g.angle), w = g.w;
    const m11 = (a * co + bb * si) * w, m12 = (-a * si + bb * co) * w, m21 = (c * co + d * si) * w, m22 = (-c * si + d * co) * w;
    const tx = g.cx - (a * mx + bb * my), ty = g.cy - (c * mx + d * my);
    // what the fit leaves over at each particle: local dents and bulges
    nodes.forEach((o, i) => { const qx = o.ox - mx, qy = o.oy - my;
      b.rx[i] = X(o) - g.cx - (a * qx + bb * qy); b.ry[i] = Y(o) - g.cy - (c * qx + d * qy); });
    // squashed outline → thicker; stretched → thinner (about the same volume)
    const zs = w * Math.min(1.45, Math.max(.7, 1 / Math.sqrt(Math.abs(a * d - bb * c) || 1)));
    const K = b.K;
    for (const p of b.parts) {
      const pos = p.mesh.geometry.attributes.position.array, r = p.rest, wi = p.wi, ww = p.ww;
      for (let i = 0, j = 0; i < p.n; i++, j += 3) {
        const x = r[j], y = r[j + 1];
        let ox = 0, oy = 0; for (let k = 0; k < K; k++) { const q = wi[i * K + k], f = ww[i * K + k]; ox += f * b.rx[q]; oy += f * b.ry[q]; }
        pos[j] = tx + m11 * x + m12 * y + ox;
        pos[j + 1] = -(ty + m21 * x + m22 * y + oy); // three.js has y up
        pos[j + 2] = r[j + 2] * zs + layer;
      }
      const geo = p.mesh.geometry; geo.attributes.position.needsUpdate = true; geo.computeVertexNormals();
    }
  }

  return {
    paint(world, w, h, ratio){
      size(w, h, ratio);
      const order = [...world.glyphs].sort((p, q) => p.z - q.z);
      let deepest = 0;
      order.forEach((g, i) => {
        let b = inst.get(g); if (b === undefined) { b = bind(g); inst.set(g, b); }
        if (!b) return;
        bend(g, b, i * 2); // later (grabbed) shapes sit a hair in front
        deepest = Math.max(deepest, g.w * .6);
      });
      catcher.position.z = -deepest; // the wall the shadows fall on sits just behind the deepest ball
      renderer.render(scene, cam);
    },
    has: kind => kind in LOOK,
    scale: kind => LOOK[kind]?.scale || 1, // true relative sizes
  };
}
