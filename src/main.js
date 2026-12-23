import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildMesh, hashString, heightmap, plant } from './terrain.js';
import { SEASONS } from './seasons.js';

const SIZE = 96;   // grid cells per side: 18,432 triangles
const WIDTH = 10;
const PEAK = 2.6;
const TREES = 520;

const $ = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true });
} catch {
  // No WebGL (an old device, or hardware acceleration turned off). Say so
  // instead of leaving an empty page, and stop this module here.
  $('stats').textContent = 'This page needs WebGL, which this browser has turned off or does not support.';
  throw new Error('WebGL is not available');
}
// Phones report a pixel ratio of 3 or more. Rendering nine times the pixels
// costs a lot for little visible gain, so cap it at 2.
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
const FOV = 32; // vertical field of view on a landscape screen, in degrees
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 260);
camera.position.set(8.4, 6, 12.2);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.enablePan = false;
controls.target.set(0, 0.7, 0);
controls.maxPolarAngle = Math.PI * 0.47; // stop the camera going under the sea
controls.minDistance = 6;
controls.maxDistance = 26;
controls.autoRotate = !calm;
controls.autoRotateSpeed = 0.9;

// A soft light from the sky and ground plus one directional "sun". Flat
// shaded faces need a directional light or every face is the same brightness.
const ambient = new THREE.HemisphereLight(0xffffff, 0x8a7f66, 1.5);
const sun = new THREE.DirectionalLight(0xffffff, 2.3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.normalBias = 0.03;
Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 40 });
scene.add(ambient, sun);

/* ── Sky ── */

const look = {
  top: new THREE.Color(), horizon: new THREE.Color(), sun: new THREE.Color(), glow: new THREE.Color(),
  deep: new THREE.Color(), shallow: new THREE.Color(), from: new THREE.Vector3(6, 10, 4),
};
const uniforms = {
  uTop: { value: look.top }, uHorizon: { value: look.horizon }, uGlow: { value: look.glow }, uSun: { value: look.sun },
  uFrom: { value: new THREE.Vector3() }, uDeep: { value: look.deep }, uShallow: { value: look.shallow },
  uHeights: { value: null }, uRise: { value: 0 }, uLevel: { value: 0 }, uTime: { value: 0 },
};
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(200, 32, 24),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms,
    vertexShader: `varying vec3 vDir; void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      uniform vec3 uTop, uHorizon, uGlow, uSun, uFrom; varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 c = mix(uHorizon, uTop, smoothstep(-0.02, 0.42, d.y));
        float s = max(dot(d, normalize(vec3(uFrom.x, uFrom.y * 0.35, uFrom.z))), 0.0);
        c = mix(c, uGlow, pow(s, 7.0) * 0.55);
        c = mix(c, uSun, smoothstep(0.9975, 0.998, s));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  }),
);
sky.frustumCulled = false;
scene.add(sky);

/* ── Sea ── */

// Rings of triangles, small near the island and larger further out.
const rings = new THREE.RingGeometry(0.0001, 1, 110, 74).rotateX(-Math.PI / 2);
{
  const p = rings.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const r = Math.hypot(p.getX(i), p.getZ(i));
    const far = (r * 8 + r ** 5 * 150) / Math.max(r, 1e-6);
    p.setXYZ(i, p.getX(i) * far, 0, p.getZ(i) * far);
  }
}
const sea = new THREE.Mesh(
  rings,
  new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `
      uniform float uTime; varying vec3 vWorld;
      void main() {
        vec3 p = position;
        float calm = smoothstep(2.0, 7.0, length(p.xz)) * 0.8 + 0.2;
        p.y += calm * (sin(p.x * 1.7 + uTime * 1.1) * 0.03 + sin(p.z * 2.3 - uTime * 0.9 + p.x) * 0.03 + sin((p.x - p.z) * 0.9 + uTime * 0.6) * 0.035);
        vec4 w = modelMatrix * vec4(p, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform sampler2D uHeights; uniform vec3 uDeep, uShallow, uHorizon, uSun, uFrom; uniform float uRise, uLevel, uTime;
      varying vec3 vWorld;
      float ground(vec2 p) {
        vec2 uv = p / ${WIDTH.toFixed(1)} + 0.5;
        if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return uRise;
        return texture2D(uHeights, uv).r * ${PEAK.toFixed(1)} + uRise;
      }
      void main() {
        // How deep it is here, from the same heights as the land.
        float depth = uLevel - ground(vWorld.xz);
        vec3 n = normalize(cross(dFdx(vWorld), dFdy(vWorld)));
        if (n.y < 0.0) n = -n;
        vec3 light = normalize(uFrom);
        vec3 c = mix(uDeep, uShallow, exp(-max(depth, 0.0) * 6.5));
        c *= 0.9 + 0.55 * (dot(n, light) - light.y) + 0.1;
        // Foam: a wash at the shore, and lines that travel in towards it.
        float wobble = sin(vWorld.x * 5.0 + uTime * 0.7) * sin(vWorld.z * 4.3 - uTime * 0.5);
        float wash = 1.0 - smoothstep(0.018, 0.03, depth - 0.012 * sin(uTime * 1.3 + wobble * 2.0));
        float line = fract(depth * 5.5 + uTime * 0.16 + wobble * 0.07);
        float lines = smoothstep(0.86, 0.9, line) * (1.0 - smoothstep(0.96, 1.0, line)) * (1.0 - smoothstep(0.1, 0.42, depth)) * step(uRise, 1.0);
        c = mix(c, vec3(1.0), max(wash, lines * 0.75) * smoothstep(-0.9, -0.1, uRise));
        vec3 view = normalize(cameraPosition - vWorld);
        c += uSun * pow(max(dot(reflect(-light, n), view), 0.0), 160.0) * 0.35;
        c = mix(c, uHorizon, smoothstep(9.0, 70.0, length(vWorld.xz)));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  }),
);
scene.add(sea);

/* ── Land ── */

const island = new THREE.Group();
scene.add(island);
const land = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
land.castShadow = land.receiveShadow = true;
island.add(land);

/** Several shapes in one, so that a whole tree is one instance. */
function join(...parts) {
  const all = parts.map((g) => (g.index ? g.toNonIndexed() : g));
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'normal']) {
    const total = all.reduce((n, g) => n + g.attributes[name].array.length, 0);
    const into = new Float32Array(total);
    let at = 0;
    for (const g of all) {
      into.set(g.attributes[name].array, at);
      at += g.attributes[name].array.length;
    }
    out.setAttribute(name, new THREE.BufferAttribute(into, 3));
  }
  return out;
}
const flat = (colour) => new THREE.MeshLambertMaterial({ color: colour, flatShading: true });
const many = (geometry, material) => {
  const mesh = new THREE.InstancedMesh(geometry, material, TREES);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.count = 0;
  island.add(mesh);
  return mesh;
};
// Firs up the hill, round ones lower down.
const firs = many(join(new THREE.ConeGeometry(0.11, 0.2, 6).translate(0, 0.16, 0), new THREE.ConeGeometry(0.085, 0.18, 6).translate(0, 0.28, 0), new THREE.ConeGeometry(0.055, 0.15, 6).translate(0, 0.39, 0)), flat('#ffffff'));
const rounds = many(join(new THREE.IcosahedronGeometry(0.115, 0).translate(0, 0.2, 0), new THREE.IcosahedronGeometry(0.08, 0).translate(0.07, 0.14, 0.03)), flat('#ffffff'));
const trunks = many(new THREE.CylinderGeometry(0.014, 0.018, 0.12, 5).translate(0, 0.05, 0), flat('#7a5540'));

// One small house, so there is a reason to go.
const house = new THREE.Group();
{
  const part = (geometry, colour) => {
    const m = new THREE.Mesh(geometry, flat(colour));
    m.castShadow = m.receiveShadow = true;
    house.add(m);
    return m;
  };
  part(new THREE.BoxGeometry(0.3, 0.3, 0.24).translate(0, 0.07, 0), '#fff6e6');
  part(new THREE.CylinderGeometry(0.001, 0.225, 0.17, 4).rotateY(Math.PI / 4).scale(1.12, 1, 0.94).translate(0, 0.3, 0), '#e2563b');
  part(new THREE.BoxGeometry(0.045, 0.14, 0.045).translate(0.08, 0.34, 0.03), '#fff6e6');
  part(new THREE.BoxGeometry(0.06, 0.11, 0.01).translate(-0.06, 0.055, 0.123), '#31566b');
  const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.01).translate(0.07, 0.12, 0.123), new THREE.MeshBasicMaterial({ color: '#ffd76a' }));
  house.add(lamp);
  house.scale.setScalar(1.25);
  island.add(house);
}

/* ── Things that move ── */

const boat = new THREE.Group();
{
  const hull = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.09, 0.13, 7, 1).scale(1, 1, 2), flat('#e2563b'));
  const deck = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.02, 7).scale(1, 1, 2).translate(0, 0.066, 0), flat('#fff1d9'));
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.8, 5).translate(0, 0.42, 0.03), flat('#7a5540'));
  const sail = (points) => {
    const m = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)))).rotateY(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: '#ffffff', side: THREE.DoubleSide }));
    m.castShadow = true;
    return m;
  };
  boat.add(hull, deck, mast, sail([[0.0, 0.14], [-0.38, 0.17], [0.0, 0.8]]), sail([[0.07, 0.16], [0.36, 0.16], [0.07, 0.68]]));
  boat.traverse((o) => (o.castShadow = true));
  scene.add(boat);
}

const clouds = Array.from({ length: 6 }, (_, i) => {
  const cloud = new THREE.Mesh(
    join(...[[0, 0, 0, 0.42], [0.45, -0.05, 0.05, 0.32], [-0.45, -0.06, 0.02, 0.3], [0.16, 0.12, -0.12, 0.33], [-0.8, -0.12, 0, 0.18]].map(([x, y, z, r]) => new THREE.IcosahedronGeometry(r, 1).scale(1, 0.72, 1).translate(x, y, z))),
    new THREE.MeshLambertMaterial({ color: '#ffffff', flatShading: true, emissive: '#ffffff', emissiveIntensity: 0.18 }),
  );
  cloud.castShadow = true;
  cloud.userData = { turn: (i / 6) * Math.PI * 2 + Math.sin(i * 5) * 0.4, out: 3.4 + ((i * 1.7) % 3.4), up: 2.9 + ((i * 0.37) % 0.8), size: 0.55 + ((i * 0.29) % 0.5) };
  scene.add(cloud);
  return cloud;
});

/* ── From a word to an island ── */

let season = SEASONS[0];
let planted = [];
/** Seconds since this island started to come up. Below zero, the last one is still going down. */
let age = 0;
let waiting = false;
const DOWN = 0.65;

function seasonFor(seed) {
  // 2096 is just a number that happens to give comet a dusk and coconut a noon.
  return SEASONS[(Math.imul(seed ^ 2096, 0x9e3779b1) >>> 13) % SEASONS.length];
}

function rebuild() {
  const seaLevel = Number($('sea').value);
  const roughness = Number($('rough').value);
  const seed = hashString($('seed').value.trim().toLowerCase());
  const heights = heightmap({ seed, size: SIZE, roughness });
  const mesh = buildMesh(heights, SIZE, { width: WIDTH, peak: PEAK, seaLevel });
  season = seasonFor(seed);

  // One colour per triangle, repeated on its three vertices.
  const colours = new Float32Array(mesh.positions.length);
  const paint = Object.fromEntries(['sand', 'grass', 'forest', 'rock', 'snow'].map((name) => [name, new THREE.Color(season[name])]));
  paint.seabed = paint.sand;
  const colour = new THREE.Color();
  for (let t = 0; t < mesh.triangles; t++) {
    // No two faces quite the same, like cut paper.
    const shade = 0.94 + ((Math.imul(t + 1, 2654435761) >>> 0) / 4294967296) * 0.12;
    colour.copy(paint[mesh.bands[t].name]).multiplyScalar(shade);
    for (let v = 0; v < 3; v++) colour.toArray(colours, t * 9 + v * 3);
  }

  // The old geometry holds GPU buffers that JavaScript's garbage collector
  // does not know about. Without dispose(), dragging a slider leaks memory
  // on the graphics card until the tab crashes.
  land.geometry.dispose();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
  geometry.computeVertexNormals();
  land.geometry = geometry;

  // The sea reads the same heights, to know where it is shallow. Half floats,
  // because every WebGL 2 device can blend between them.
  uniforms.uHeights.value?.dispose();
  const half = new Uint16Array(heights.length);
  heights.forEach((h, i) => (half[i] = THREE.DataUtils.toHalfFloat(h)));
  const texture = new THREE.DataTexture(half, SIZE + 1, SIZE + 1, THREE.RedFormat, THREE.HalfFloatType);
  texture.magFilter = texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  uniforms.uHeights.value = texture;
  uniforms.uLevel.value = seaLevel * PEAK;
  sea.position.y = seaLevel * PEAK;

  planted = plant(heights, SIZE, { seed, seaLevel, most: TREES });
  const tint = season.trees.map((c) => new THREE.Color(c));
  let [f, r] = [0, 0];
  planted.forEach((tree) => {
    tree.fir = season.name === 'winter dusk' || tree.height > 0.42;
    tree.at = tree.fir ? f++ : r++;
    (tree.fir ? firs : rounds).setColorAt(tree.at, colour.copy(tint[Math.floor(tree.shade * tint.length)]));
  });
  firs.count = f;
  rounds.count = r;
  trunks.count = planted.length;
  for (const m of [firs, rounds]) if (m.instanceColor) m.instanceColor.needsUpdate = true;

  // The house goes on the flattest grass near the water.
  const n = SIZE + 1;
  let best = null;
  for (let j = 6; j < SIZE - 6; j++)
    for (let i = 6; i < SIZE - 6; i++) {
      const h = heights[j * n + i];
      const above = (h - seaLevel) / (1 - seaLevel);
      if (above < 0.09 || above > 0.3) continue;
      let slope = 0;
      for (const [di, dj] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) slope = Math.max(slope, Math.abs(heights[(j + dj) * n + i + di] - h));
      if (!best || slope + above * 0.05 < best.slope) best = { slope: slope + above * 0.05, i, j, h };
    }
  house.visible = Boolean(best);
  if (best) {
    const [x, z] = [(best.i / SIZE - 0.5) * WIDTH, (best.j / SIZE - 0.5) * WIDTH];
    house.position.set(x, best.h * PEAK, z);
    house.rotation.y = Math.atan2(x, z);
    // Nobody plants a tree in the kitchen.
    for (const tree of planted) tree.cleared = Math.hypot((tree.u - 0.5) * WIDTH - x, (tree.v - 0.5) * WIDTH - z) < 0.34;
  }

  // The word goes in the URL, so an island can be shared as a link.
  history.replaceState(null, '', `?seed=${encodeURIComponent($('seed').value)}`);
}

const M = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const V = new THREE.Vector3();
const S = new THREE.Vector3();

/** Trees come up one after another, starting at the beach. */
function growTrees() {
  planted.forEach((tree, i) => {
    const t = clamp((age - 0.75 - tree.height * 1.5 - tree.shade * 0.3) * 3.2);
    const pop = t <= 0 ? 0 : 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2;
    E.set(0, tree.shade * 40, 0);
    M.compose(V.set((tree.u - 0.5) * WIDTH, tree.height * PEAK - 0.02, (tree.v - 0.5) * WIDTH), Q.setFromEuler(E), S.setScalar(tree.cleared ? 0 : Math.max(0, pop) * tree.scale));
    (tree.fir ? firs : rounds).setMatrixAt(tree.at, M);
    trunks.setMatrixAt(i, M);
  });
  for (const m of [firs, rounds, trunks]) m.instanceMatrix.needsUpdate = true;
}

/** Sends this island down and the next one up. */
function change() {
  fit();
  if (calm) {
    rebuild();
    age = 99;
    growTrees();
    paint(1);
    return;
  }
  if (!waiting) age = age > 0.5 ? -DOWN : age;
  waiting = true;
}
function fit() {
  document.documentElement.style.setProperty('--size', Math.min(1, 8.5 / Math.max(1, $('seed').value.length)));
}

const goal = { a: new THREE.Color(), v: new THREE.Vector3() };
/** Moves the sky, the light and the sea towards this island's weather. */
function paint(k) {
  const to = (colour, hex) => colour.lerp(goal.a.set(hex), k);
  to(look.top, season.sky[0]);
  to(look.horizon, season.sky[1]);
  to(look.glow, season.glow);
  to(look.sun, season.sun);
  to(look.deep, season.deep);
  to(look.shallow, season.shallow);
  look.from.lerp(goal.v.set(...season.from), k);
  uniforms.uFrom.value.copy(look.from);
  sun.position.copy(look.from).normalize().multiplyScalar(16);
  sun.color.copy(look.sun);
  ambient.color.copy(look.horizon).lerp(goal.a.set('#ffffff'), 0.45);
  ambient.groundColor.copy(look.deep).lerp(goal.a.set('#b09a86'), 0.6);
}

function resize() {
  const { innerWidth: w, innerHeight: h } = window;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  // three.js fixes the vertical field of view, so on a tall phone screen the
  // sides get cropped and the island no longer fits. Below a square aspect,
  // hold the horizontal view constant instead and widen the vertical one.
  const half = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  camera.fov = camera.aspect >= 1.15 ? FOV : THREE.MathUtils.radToDeg(2 * Math.atan((half * 1.15) / camera.aspect));
  // The word needs the top of the picture, so the island sits a little low.
  camera.setViewOffset(w, h, 0, -h * 0.07, w, h);
  camera.updateProjectionMatrix();
}

const WORDS = ['monsoon', 'mango', 'marmalade', 'lantern', 'kingfisher', 'pepper', 'thunder', 'jasmine', 'tamarind', 'pancake', 'harbor', 'ember', 'biscuit', 'comet', 'lagoon', 'saffron', 'paprika', 'walnut', 'firefly', 'tide', 'plum', 'velvet', 'coconut', 'origami'];

$('seed').value = new URLSearchParams(location.search).get('seed')?.slice(0, 24) ?? 'monsoon';
let typing;
$('seed').addEventListener('input', () => {
  fit();
  clearTimeout(typing);
  typing = setTimeout(change, 260);
});
for (const id of ['rough', 'sea'])
  $(id).addEventListener('input', () => {
    rebuild();
    age = Math.max(age, 9);
    growTrees();
  });
$('random').addEventListener('click', () => {
  const others = WORDS.filter((w) => w !== $('seed').value);
  $('seed').value = others[Math.floor(Math.random() * others.length)];
  change();
});
const spin = (on) => {
  controls.autoRotate = on;
  $('spin').setAttribute('aria-pressed', String(on));
  $('spin').textContent = on ? 'stop turning' : 'turn';
};
$('spin').addEventListener('click', () => spin(!controls.autoRotate));
spin(!calm);

window.addEventListener('resize', resize);
resize();
fit();
rebuild();
paint(1);
if (calm) age = 99;
growTrees();

let before = performance.now();
let time = 0;
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - before) / 1000));
  before = now;
  if (!calm) time += dt;
  uniforms.uTime.value = time;
  age += dt;
  if (waiting && age >= 0) {
    waiting = false;
    age = 0;
    rebuild();
  }
  // Down with a sigh, up with a bounce.
  let rise = 0;
  if (age < 0) {
    const t = clamp(1 + age / DOWN);
    rise = -(t * t * t) * (PEAK + 0.4);
  } else {
    const t = clamp(age / 1.5);
    rise = -(PEAK + 0.4) * Math.exp(-5.2 * t) * Math.cos(t * 5.4) * (1 - t);
  }
  island.position.y = uniforms.uRise.value = rise;
  if (age >= 0 && age < 5) growTrees();
  if (age >= 0) paint(1 - Math.exp(-dt * 3.2));

  const turn = time * 0.13 + 0.8;
  const out = 5.3 + Math.sin(turn * 3) * 0.25;
  boat.position.set(Math.cos(turn) * out, sea.position.y + 0.04 + Math.sin(time * 1.5) * 0.025, Math.sin(turn) * out);
  boat.rotation.set(Math.sin(time * 1.2) * 0.04, -turn, Math.sin(time * 0.9) * 0.07 + 0.06);
  for (const c of clouds) {
    const { turn: t0, out: far, up, size } = c.userData;
    const t = t0 + time * 0.035;
    c.position.set(Math.cos(t) * far, up + Math.sin(time * 0.4 + t0) * 0.05, Math.sin(t) * far);
    c.rotation.y = -t + 1.2;
    c.scale.setScalar(size);
  }
  sky.position.copy(camera.position);
  controls.update();
  renderer.render(scene, camera);
}
renderer.setAnimationLoop(frame);
