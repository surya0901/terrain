import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildMesh, hashString, heightmap, landShare } from './terrain.js';

const SIZE = 96;   // grid cells per side: 18,432 triangles
const WIDTH = 10;
const PEAK = 2.6;
const SKY = 0xb9d7e8;

const $ = (id) => document.getElementById(id);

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
document.body.prepend(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 18, 42);

const FOV = 42; // vertical field of view on a landscape screen, in degrees
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
camera.position.set(9, 7, 11);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 0.6, 0);
controls.maxPolarAngle = Math.PI * 0.48; // stop the camera going under the sea
controls.minDistance = 6;
controls.maxDistance = 26;
controls.autoRotate = !matchMedia('(prefers-reduced-motion: reduce)').matches;
controls.autoRotateSpeed = 0.7;

// A soft light from the sky and ground plus one directional "sun". Flat
// shaded faces need a directional light or every face is the same brightness.
scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7f66, 1.15));
const sun = new THREE.DirectionalLight(0xfff1d6, 2.2);
sun.position.set(6, 9, 4);
scene.add(sun);

const land = new THREE.Mesh(
  new THREE.BufferGeometry(),
  new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0 }),
);
scene.add(land);

const sea = new THREE.Mesh(
  new THREE.CircleGeometry(60, 48).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0x3f86b8, roughness: 0.35, metalness: 0.1 }),
);
scene.add(sea);

const colour = new THREE.Color();

function rebuild() {
  const seaLevel = Number($('sea').value);
  const roughness = Number($('rough').value);
  const heights = heightmap({ seed: hashString($('seed').value), size: SIZE, roughness });
  const mesh = buildMesh(heights, SIZE, { width: WIDTH, peak: PEAK, seaLevel });

  // One colour per triangle, repeated on its three vertices.
  const colours = new Float32Array(mesh.positions.length);
  for (let t = 0; t < mesh.triangles; t++) {
    // THREE.Color converts the sRGB hex value into the linear space the renderer works in.
    colour.setHex(mesh.bands[t].colour);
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

  sea.position.y = seaLevel * PEAK;
  $('rough-out').textContent = roughness.toFixed(2);
  $('sea-out').textContent = seaLevel.toFixed(2);
  $('stats').textContent = `${mesh.triangles.toLocaleString()} triangles · ${Math.round(landShare(heights, seaLevel) * 100)}% land`;

  // The seed goes in the URL, so an island can be shared as a link.
  history.replaceState(null, '', `?seed=${encodeURIComponent($('seed').value)}`);
}

function resize() {
  const { innerWidth: w, innerHeight: h } = window;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  // three.js fixes the vertical field of view, so on a tall phone screen the
  // sides get cropped and the island no longer fits. Below a square aspect,
  // hold the horizontal view constant instead and widen the vertical one.
  const half = Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  camera.fov = camera.aspect >= 1 ? FOV : THREE.MathUtils.radToDeg(2 * Math.atan(half / camera.aspect));
  camera.updateProjectionMatrix();
}

const WORDS = ['amber', 'basalt', 'cedar', 'delta', 'ember', 'fjord', 'grove', 'harbor', 'isle', 'juniper', 'kelp', 'lagoon', 'mesa', 'north', 'opal', 'pine', 'quartz', 'reef', 'slate', 'tide'];

$('seed').value = new URLSearchParams(location.search).get('seed') ?? 'edison';
for (const id of ['seed', 'rough', 'sea']) $(id).addEventListener('input', rebuild);
$('random').addEventListener('click', () => {
  const pick = () => WORDS[Math.floor(Math.random() * WORDS.length)];
  $('seed').value = `${pick()}-${pick()}-${Math.floor(Math.random() * 90 + 10)}`;
  rebuild();
});
$('spin').addEventListener('click', () => {
  controls.autoRotate = !controls.autoRotate;
  $('spin').setAttribute('aria-pressed', String(controls.autoRotate));
});
$('spin').setAttribute('aria-pressed', String(controls.autoRotate));

window.addEventListener('resize', resize);
resize();
rebuild();

renderer.setAnimationLoop(() => {
  controls.update();
  renderer.render(scene, camera);
});

if (import.meta.env.DEV) Object.assign(window, { __terrain: { renderer, controls, land } });
