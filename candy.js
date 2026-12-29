/* ═══════════════════════════════════════════════════════════════════════════
   The glossy candy look for the landing (?look=candy), loaded only for that look.

   The equipment is real 3D (three.js): the glossy candy football and basketball from
   clay.html, style 1. The jelly engine still runs the physics. Every frame, each
   object's surface is bent to follow its particles, on the GPU: the CPU sends about
   30 numbers per shape (the fit and each particle's leftover), and the vertex shader
   bends every point, so model detail costs the processor nothing.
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
import { ITEMS } from './candy-items.js?v=8'; // soccer ball, baseball, bat, running spike

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/* style 1, "Glossy candy" (clay.html) */
const LOOK = {
  basketball: { geo: { depth: .075, w: .1, bulge: .025, puffW: .3 },
    mat: { color: '#ff7a2e', roughness: .3, clearcoat: .7, clearcoatRoughness: .18, sheen: .5, sheenColor: '#ffc89a', sheenRoughness: .4 },
    groove: ['#d94a10', .55, .1], micro: [1, 55, .14], rim: ['#ffb27a', .35], turn: [.45, -.5, .12] },
  football: { geo: { depth: .06, w: .075, bulge: .05, puffW: .28 },
    mat: { color: '#8a4824', roughness: .28, clearcoat: .8, clearcoatRoughness: .15, sheen: .5, sheenColor: '#e6a777', sheenRoughness: .4 },
    groove: ['#4a200c', .5, .1], rim: ['#d99a6c', .35], stripe: '#ffffff', turn: [1.2, 0, 0], scale: 1.14, // glossy brown leather (was blue #3d6cf5); 28 cm long vs the basketball's 24
    lace: { color: '#ffffff', roughness: .3, clearcoat: .8, clearcoatRoughness: .2, sheen: .3, sheenColor: '#ffffff' } },
};
/* every kind on the landing, by its collider's name in shapes/chunky/ → where its model comes from */
const FROM_ITEMS = { soccer: 'soccer', baseball: 'baseball', 'bat-candy': 'bat', 'spike-c': 'spike', // spike-c.svg traces option C's side outline (spike.svg was the slipper's)
 
  volleyball: 'volleyball', 'tennis-ball': 'tennis', puck: 'puck', stopwatch: 'stopwatch' };
// the traffic cone was dropped from the rotation (2026-12-24, "what sport is that"); its model stays in candy-items.js
export const KINDS = [...Object.keys(LOOK), ...Object.keys(FROM_ITEMS)];
/* how bendy each kind looks (1 = all the jelly's local wobble). Balls squish; a bat or a shoe that bends
   like a noodle reads as broken, so they mostly keep their shape and squash as a whole */
const STIFF = { 'bat-candy': .2, 'spike-c': .35, cone: .4, puck: .55, stopwatch: .55 };
const stiffOf = kind => STIFF[kind] ?? 1;
const scaleOf = kind => LOOK[kind]?.scale ?? ITEMS[FROM_ITEMS[kind]]?.scale ?? 1;

/* ── material: clay.html's shader patch, trimmed to grooves, stripes, micro-texture and rim glow.
   Patterns are read from aRest (the undeformed surface), so they stay put on the ball as it squishes ── */
const NOISE = `
vec3 h33(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p, p.yxz+33.33); return fract((p.xxy+p.yxx)*p.zyx); }
float cell1(vec3 p){ vec3 i=floor(p), f=fract(p); float d=9.0;
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) for(int z=-1;z<=1;z++){
    vec3 o=vec3(float(x),float(y),float(z)); vec3 r=o+0.15+0.7*h33(i+o)-f; d=min(d,dot(r,r)); }
  return sqrt(d); }
float microH(vec3 p){ float c = cell1(p*uMicroFreq); return 1.0 - min(c*c*1.6, 1.0); }`;
export const MAX_NODES = 64; // particles per shape the shader can follow (chunky colliders use 13-34)
const BEND = `
  uniform vec4 uM; uniform vec2 uT; uniform vec2 uZ; uniform vec2 uRes[${64}]; uniform vec2 uNode[${64}]; uniform int uN;
  // position: the rest surface in the shape's units (x right, y down, z to the viewer).
  // uM: the fit (shape units -> pixels), uT: where the origin lands, uZ: (depth scale, layer),
  // uNode: each particle at rest (shape units), uRes: its leftover after the fit (pixels).
  // Every particle pulls on every point with a smooth falloff (no nearest-4 switching, so no tears or steps),
  // and bJ, the local stretch of the whole bend, turns the normals so bends are lit as bends.
  vec2 bS; mat2 bJ; bool bDone = false;
  void bendAll(vec3 p){
    const float S2 = .16 * .16;
    float G = 1e-8; vec2 R = vec2(0.), D = vec2(0.); mat2 RD = mat2(0.);
    for (int i = 0; i < ${64}; i++) { if (i >= uN) break;
      vec2 d = p.xy - uNode[i]; float g = exp(-dot(d, d) / S2);
      G += g; R += g * uRes[i]; D += g * d; RD += g * outerProduct(uRes[i], d); }
    R /= G; D /= G; RD /= G;
    mat2 M = mat2(uM.x, uM.z, uM.y, uM.w);
    bS = uT + M * p.xy + R;
    bJ = M - 2. / S2 * (RD - outerProduct(R, D));
    bDone = true;
  }
  vec3 bendP(vec3 p){ if (!bDone) bendAll(p); return vec3(bS.x, -bS.y, p.z*uZ.x + uZ.y); } // three.js has y up
  vec3 bendN(vec3 n){
    mat2 J = bJ; if (abs(determinant(J)) < 1e-6) J = mat2(uM.x, uM.z, uM.y, uM.w);
    vec2 q = transpose(inverse(J)) * n.xy;
    return normalize(vec3(q.x, -q.y, n.z/uZ.x));
  }`;
export function bendUniforms(){
  return { uM: { value: new THREE.Vector4(1, 0, 0, 1) }, uT: { value: new THREE.Vector2() }, uZ: { value: new THREE.Vector2(1, 0) },
    uRes: { value: new Float32Array(MAX_NODES * 2) }, uNode: { value: new Float32Array(MAX_NODES * 2) }, uN: { value: 0 } };
}
function bendVertex(src){
  return src.replace('#include <common>', '#include <common>\n' + BEND)
    .replace('#include <beginnormal_vertex>', 'bendAll(position); vec3 objectNormal = bendN(vec3(normal));\n#ifdef USE_TANGENT\nvec3 objectTangent = vec3(tangent.xyz);\n#endif')
    .replace('#include <begin_vertex>', 'vec3 transformed = bendP(position);');
}
function depthMaterial(bend){ // the shadow pass bends the same way
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.customProgramCacheKey = () => 'candy-depth';
  m.onBeforeCompile = sh => { Object.assign(sh.uniforms, bend); sh.vertexShader = bendVertex(sh.vertexShader); };
  return m;
}
function candyMaterial(params, o = {}, bend = bendUniforms()) {
  const defines = {};
  if (o.panel) defines.PANELS = 1;
  if (o.micro) defines.MICRO = 1;
  if (o.stripe) defines.STRIPES = 1;
  const u = {
    uGrooveColor: { value: new THREE.Color(o.groove?.[0] || '#000') }, uGrooveMix: { value: o.groove?.[1] || 0 }, uGrooveAO: { value: o.groove?.[2] || 0 },
    uStripe: { value: new THREE.Vector2(.6, .7) }, uStripeColor: { value: new THREE.Color(o.stripe || '#fff') },
    uMicroFreq: { value: o.micro?.[1] || 1 }, uMicroAmp: { value: o.micro?.[2] || 0 },
    uGlowColor: { value: new THREE.Color(o.rim?.[0] || '#000') }, uRim: { value: o.rim?.[1] || 0 },
    uPanelColor: { value: new THREE.Color(o.panel || '#000') },
    ...bend,
  };
  const m = new THREE.MeshPhysicalMaterial(params);
  m.defines = { ...m.defines, ...defines };
  m.customProgramCacheKey = () => 'candy' + JSON.stringify(defines);
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = bendVertex(sh.vertexShader)
      .replace('#include <common>', `#include <common>
        attribute float aGroove; attribute vec3 aRest; varying float vGroove; varying vec3 vRest;
        #ifdef PANELS
        attribute float aPanel; varying float vPanel;
        #endif`)
      .replace('vec3 transformed = bendP(position);', `vec3 transformed = bendP(position);
        vGroove = aGroove; vRest = aRest;
        #ifdef PANELS
        vPanel = aPanel;
        #endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vGroove; varying vec3 vRest;
        #ifdef PANELS
        varying float vPanel; uniform vec3 uPanelColor;
        #endif
        uniform vec3 uGrooveColor; uniform float uGrooveMix; uniform float uGrooveAO;
        uniform vec2 uStripe; uniform vec3 uStripeColor; uniform float uMicroFreq; uniform float uMicroAmp;
        uniform vec3 uGlowColor; uniform float uRim;
        ${NOISE}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        #ifdef PANELS
        diffuseColor.rgb = mix(diffuseColor.rgb, uPanelColor, smoothstep(.35, .65, vPanel));
        #endif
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

/* each kind: its parts as geometry + material settings, posed as they're seen (turned) */
function model(kind) {
  const L = LOOK[kind], I = ITEMS[FROM_ITEMS[kind]];
  const parts = I ? I.build(THREE, { mergeVertices, mergeGeometries }).map(p => ({ geo: p.geo, spec: [p.mat.params, p.mat] }))
    : kind === 'basketball'
    ? [{ geo: ballGeo(L.geo, 48), spec: [L.mat, L] }]
    : [{ geo: footGeo(L.geo, 160, 128), spec: [L.mat, L] },
       { geo: laceGeo(L.geo), spec: [L.lace, { rim: ['#ffffff', .15] }] }];
  const turn = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...(L || I).turn));
  let hx = 0, hy = 0;
  for (const p of parts) {
    const g = p.geo;
    g.setAttribute('aRest', g.attributes.position.clone()); // the pattern coordinates: never bent
    g.applyMatrix4(turn); g.computeVertexNormals();          // the pose it's seen in
    const pos = g.attributes.position;
  }
  // centre the posed model on its bounding box, so it lines up with its collider (centred the same way). Lopsided
  // models (the spike: pins below, a low heel above) were otherwise squashed into the collider
  const box = new THREE.Box3(); for (const p of parts) { p.geo.computeBoundingBox(); box.union(p.geo.boundingBox); }
  const mid = box.getCenter(new THREE.Vector3()); mid.z = 0;
  for (const p of parts) {
    p.geo.translate(-mid.x, -mid.y, 0); const pos = p.geo.attributes.position;
    for (let i = 0; i < pos.count; i++) { hx = Math.max(hx, Math.abs(pos.getX(i))); hy = Math.max(hy, Math.abs(pos.getY(i))); }
  }
  return { kind, parts, hx, hy, bound: null };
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

  // models are built the first time a shape of that kind appears (3–8 of the 10 per visit), not all up front
  const models = {}; const modelOf = k => models[k] ??= (KINDS.includes(k) ? model(k) : null);
  const inst = new Map(); // glyph → its meshes and uniforms
  let W = 0, H = 0, ratio = 1, lowered = false;

  function size(w, h, r){
    if (lowered) r = Math.min(r, 1);
    if (w === W && h === H && r === ratio) return;
    W = w; H = h; ratio = r; renderer.setPixelRatio(r); renderer.setSize(w, h, false);
    Object.assign(cam, { left: 0, right: w, top: 0, bottom: -h }); cam.updateProjectionMatrix();
    const s = Math.max(w, h);
    key.target.position.set(w / 2, -h / 2, 0);
    key.position.set(w / 2 - .32 * 2000, -h / 2 + .55 * 2000, 2000); // light from upper left, mostly from the front
    Object.assign(key.shadow.camera, { left: -s, right: s, top: s, bottom: -s, near: 10, far: 5000 }); key.shadow.camera.updateProjectionMatrix();
    catcher.scale.set(w * 3, h * 3, 1); catcher.position.set(w / 2, -h / 2, 0);
  }

  /* once per kind (every shape of a kind has the same collider layout): size the model to the collider's
     outline and note where its particles sit at rest. The geometry is then shared by every copy */
  function bindKind(M, g){
    const rad = g.radius / g.w; let cx = 0, cy = 0;
    for (const s of g.info.strokes) for (const p of s.points) { cx = Math.max(cx, Math.abs(p.x)); cy = Math.max(cy, Math.abs(p.y)); }
    const sx = (cx + rad) / M.hx * .97, sy = (cy + rad) / M.hy * .97, sz = Math.sqrt(sx * sy);
    const co = Math.cos(-g.angle), si = Math.sin(-g.angle); // particles at rest, in the shape's units (undo the starting angle and size)
    const nodes = g.nodes.map(n => ({ x: (n.ox * co - n.oy * si) / g.w, y: (n.ox * si + n.oy * co) / g.w }));
    const geos = M.parts.map(p => {
      const geo = p.geo.clone(), pos = geo.attributes.position, nor = geo.attributes.normal, n = pos.count;
      const v = new THREE.Vector3();
      for (let i = 0; i < n; i++) {
        const x = pos.getX(i) * sx, y = -pos.getY(i) * sy, z = pos.getZ(i) * sz; // to screen orientation: y down
        pos.setXYZ(i, x, y, z);
        v.set(nor.getX(i) / sx, -nor.getY(i) / sy, nor.getZ(i) / sz).normalize(); nor.setXYZ(i, v.x, v.y, v.z);
      }
      return geo;
    });
    return { geos, count: g.nodes.length, rest: Float32Array.from(nodes.flatMap(q => [q.x, q.y])) };
  }

  function bind(g){
    const M = modelOf(g.char); if (!M || g.nodes.length > MAX_NODES) return null;
    if (!M.bound || M.bound.count !== g.nodes.length) M.bound = bindKind(M, g);
    const bend = bendUniforms(); bend.uNode.value.set(M.bound.rest); bend.uN.value = M.bound.count;
    const meshes = M.parts.map((p, k) => {
      const mesh = new THREE.Mesh(M.bound.geos[k], candyMaterial(p.spec[0], p.spec[1], bend));
      mesh.customDepthMaterial = depthMaterial(bend);
      mesh.castShadow = true; mesh.frustumCulled = false; scene.add(mesh);
      return mesh;
    });
    return { bend, meshes, stiff: stiffOf(g.char) };
  }

  function bend(g, b, layer){ // the fit and the leftovers: all the CPU does per shape
    const nodes = g.nodes, n = nodes.length, X = o => o._animX ?? o.x, Y = o => o._animY ?? o.y;
    let mx = 0, my = 0; for (const o of nodes) { mx += o.ox; my += o.oy; } mx /= n; my /= n;
    let qxx = 0, qxy = 0, qyy = 0, pxx = 0, pxy = 0, pyx = 0, pyy = 0;
    for (const o of nodes) { const qx = o.ox - mx, qy = o.oy - my, px = X(o) - g.cx, py = Y(o) - g.cy;
      qxx += qx * qx; qxy += qx * qy; qyy += qy * qy; pxx += px * qx; pxy += px * qy; pyx += py * qx; pyy += py * qy; }
    // steady the fit: a shape whose particles sit nearly in a line (the bat) says nothing about stretch across
    // that line, so the plain fit can blow up. Pull every direction gently toward the best pure rotation
    // (λ ≈ the stroke's own thickness), which only matters where the particles can't decide
    const lam = n * g.radius * g.radius, rot = Math.atan2(pyx - pxy, pxx + pyy), rc = Math.cos(rot) * lam, rs = Math.sin(rot) * lam;
    qxx += lam; qyy += lam; pxx += rc; pxy -= rs; pyx += rs; pyy += rc;
    const det = qxx * qyy - qxy * qxy; if (Math.abs(det) < 1e-9) return;
    const a = (pxx * qyy - pxy * qxy) / det, bb = (pxy * qxx - pxx * qxy) / det, c = (pyx * qyy - pyy * qxy) / det, d = (pyy * qxx - pyx * qxy) / det;
    const co = Math.cos(g.angle), si = Math.sin(g.angle), w = g.w, u = b.bend;
    u.uM.value.set((a * co + bb * si) * w, (-a * si + bb * co) * w, (c * co + d * si) * w, (-c * si + d * co) * w);
    u.uT.value.set(g.cx - (a * mx + bb * my), g.cy - (c * mx + d * my));
    // squashed outline → thicker; stretched → thinner (about the same volume)
    u.uZ.value.set(w * Math.min(1.45, Math.max(.7, 1 / Math.sqrt(Math.abs(a * d - bb * c) || 1))), layer);
    const r = u.uRes.value;
    const k = b.stiff; // how much of the local wobble shows: balls all of it, the bat and the spike a little
    nodes.forEach((o, i) => { const qx = o.ox - mx, qy = o.oy - my;
      r[i * 2] = k * (X(o) - g.cx - (a * qx + bb * qy)); r[i * 2 + 1] = k * (Y(o) - g.cy - (c * qx + d * qy)); });
  }

  /* quality: if moving frames come slowly, drop to 1x resolution and a smaller shadow map. The first 2.5 s
     are skipped: they're always slow (shaders compiling, shapes popping in) on any device */
  const gaps = []; let last = 0, born = 0;
  function watch(){
    if (lowered || gaps.length >= 60) return;
    const t = performance.now(); born ||= t; if (t - born > 2500 && last && t - last < 200) gaps.push(t - last); last = t;
    if (gaps.length === 60) {
      const med = [...gaps].sort((p, q) => p - q)[30];
      if (med > 24) {
        lowered = true; key.shadow.mapSize.set(1024, 1024);
        // both shadow buffers go (the soft-shadow pass keeps its own); three.js rebuilds them at the new size
        key.shadow.map?.dispose(); key.shadow.map = null; key.shadow.mapPass?.dispose(); key.shadow.mapPass = null;
        W = 0; size(innerWidth, innerHeight, ratio);
      }
    }
  }

  return {
    paint(world, w, h, r){
      size(w, h, r); watch();
      const order = [...world.glyphs].sort((p, q) => p.z - q.z);
      let deepest = 0, built = 0;
      order.forEach((g, i) => {
        // building a kind's model is the slow part (~50 ms): at most one new kind a frame, so the first frames don't
        // freeze. A shape whose kind isn't built yet waits a frame or two; they're still popping in, one after another
        if (!(g.char in models) && built++) return;
        let b = inst.get(g); if (b === undefined) { b = bind(g); inst.set(g, b); }
        if (!b) return;
        bend(g, b, i * 2); // later (grabbed) shapes sit a hair in front
        deepest = Math.max(deepest, g.w * .6);
      });
      catcher.position.z = -deepest; // the wall the shadows fall on sits just behind the deepest ball
      renderer.render(scene, cam);
    },
    kinds: KINDS, // collider names (shapes/chunky/<kind>.svg)
    has: kind => KINDS.includes(kind),
    scale: scaleOf, // art-directed sizes: basketball 1, football 1.14, soccer .95, baseball .55, bat 1.6, spike 1.15,
    // volleyball .95, tennis .45, puck .55, cone 1.05, stopwatch .62
    get lowered(){ return lowered; },
    get scene(){ return scene; }, // for the console
  };
}
