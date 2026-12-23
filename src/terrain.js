// Island generation. Numbers in, numbers out: nothing here imports three.js,
// so it runs and is tested in plain Node.
//
// seed -> noise -> layered noise (fbm) -> island mask -> heights -> triangles

export function hashString(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Value noise: random values on a grid of whole-number points, blended
// smoothly in between. The result is random but continuous, which is what
// makes it look like terrain instead of static.
export function makeNoise(seed) {
  const SIZE = 256;
  const rand = mulberry32(seed);
  const values = Float32Array.from({ length: SIZE * SIZE }, rand);
  const at = (x, y) => values[(y & 255) * SIZE + (x & 255)];
  // Smoothstep. Blending with plain linear weights leaves visible creases
  // along the grid lines. This curve has zero slope at both ends, so
  // neighbouring cells meet without a kink.
  const fade = (t) => t * t * (3 - 2 * t);

  return (x, y) => {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const tx = fade(x - x0);
    const ty = fade(y - y0);
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
    const bottom = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
    return top + (bottom - top) * ty; // 0..1
  };
}

// Fractal noise: add several layers ("octaves") of the same noise. Each
// layer has twice the detail and, by default, half the strength of the one
// before. The first gives mountains and valleys, the later ones give
// boulders and ripples. `roughness` is how much each finer layer counts.
export function fbm(noise, x, y, octaves = 5, roughness = 0.5) {
  let total = 0;
  let amplitude = 1;
  let frequency = 1;
  let max = 0;
  for (let i = 0; i < octaves; i++) {
    total += noise(x * frequency, y * frequency) * amplitude;
    max += amplitude;
    amplitude *= roughness;
    frequency *= 2;
  }
  return total / max; // normalised back to 0..1
}

// Heights for a (size + 1) x (size + 1) grid of points, each 0..1.
export function heightmap({ seed, size = 96, scale = 3.2, octaves = 5, roughness = 0.5 }) {
  const noise = makeNoise(seed);
  const n = size + 1;
  const heights = new Float32Array(n * n);

  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const u = i / size;
      const v = j / size;
      const raw = fbm(noise, u * scale, v * scale, octaves, roughness);

      // Island mask. Noise alone runs off the edge of the map mid-mountain.
      // Subtracting a value that grows with distance from the centre pushes
      // the borders under water, so every map is surrounded by sea.
      const dx = u * 2 - 1;
      const dy = v * 2 - 1;
      const distance = Math.min(1, Math.hypot(dx, dy));
      const mask = 1 - distance ** 2.2;

      // Stretch contrast around the middle so there are real peaks and real lowlands.
      const shaped = Math.min(1, Math.max(0, (raw - 0.5) * 1.9 + 0.5));
      heights[j * n + i] = Math.max(0, shaped * mask);
    }
  }
  return heights;
}

// Height bands and their colours, lowest first.
export const BANDS = [
  { upTo: 0.1, name: 'sand', colour: 0xd9c38a },
  { upTo: 0.36, name: 'grass', colour: 0x7fb069 },
  { upTo: 0.58, name: 'forest', colour: 0x3f7a4d },
  { upTo: 0.78, name: 'rock', colour: 0x7c7a78 },
  { upTo: Infinity, name: 'snow', colour: 0xf2f4f6 },
];

export function bandFor(height, seaLevel) {
  if (height <= seaLevel) return { name: 'seabed', colour: 0x2f6f96 };
  // Bands are measured above the water line, so raising the sea does not
  // turn the beach into forest. There is always sand at the shore.
  const above = (height - seaLevel) / (1 - seaLevel);
  return BANDS.find((band) => above <= band.upTo);
}

// Turn the height grid into triangles.
//
// Vertices are NOT shared between triangles. With shared vertices the
// renderer averages the surrounding faces' normals and the surface looks
// smooth. Giving every triangle its own three vertices gives each face a
// single normal and a single colour, which is the faceted low-poly look.
// The cost is six vertices per grid cell instead of roughly one.
export function buildMesh(heights, size, { width = 10, peak = 2.6, seaLevel = 0.18 } = {}) {
  const n = size + 1;
  const cells = size * size;
  const positions = new Float32Array(cells * 18); // 2 triangles x 3 vertices x 3 numbers
  const bands = new Array(cells * 2);
  const point = (i, j) => [(i / size - 0.5) * width, heights[j * n + i] * peak, (j / size - 0.5) * width];

  let p = 0;
  let t = 0;
  const push = (a, b, c, meanHeight) => {
    for (const v of [a, b, c]) {
      positions[p++] = v[0];
      positions[p++] = v[1];
      positions[p++] = v[2];
    }
    bands[t++] = bandFor(meanHeight, seaLevel);
  };

  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const a = point(i, j);
      const b = point(i + 1, j);
      const c = point(i, j + 1);
      const d = point(i + 1, j + 1);
      const h = (ii, jj) => heights[jj * n + ii];
      // Counter-clockwise when seen from above, so the faces point up.
      push(a, c, b, (h(i, j) + h(i, j + 1) + h(i + 1, j)) / 3);
      push(b, c, d, (h(i + 1, j) + h(i, j + 1) + h(i + 1, j + 1)) / 3);
    }
  }
  return { positions, bands, triangles: cells * 2 };
}

// Where the trees stand. Every spot is a point on the grid, moved a little so
// they do not line up, and kept only where the ground is right for a tree:
// above the beach, below the bare rock, and not on a cliff.
export function plant(heights, size, { seed, seaLevel = 0.18, most = 520 } = {}) {
  const n = size + 1;
  const rand = mulberry32(seed ^ 0x7ee5);
  // A second, coarser noise decides where the woods are, so there are clearings too.
  const woods = makeNoise(seed ^ 0x3a17);
  const trees = [];
  for (let tries = 0; tries < most * 14 && trees.length < most; tries++) {
    const x = rand() * (size - 2) + 1;
    const y = rand() * (size - 2) + 1;
    const [i, j] = [Math.floor(x), Math.floor(y)];
    const [tx, ty] = [x - i, y - j];
    const [a, b, c, d] = [heights[j * n + i], heights[j * n + i + 1], heights[(j + 1) * n + i], heights[(j + 1) * n + i + 1]];
    const height = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    const { name } = bandFor(height, seaLevel);
    if (name !== 'grass' && name !== 'forest') continue;
    if (Math.max(a, b, c, d) - Math.min(a, b, c, d) > 0.055) continue;
    if (woods(x * 0.11, y * 0.11) < (name === 'forest' ? 0.34 : 0.55)) continue;
    trees.push({ u: x / size, v: y / size, height, scale: 0.65 + rand() * 0.7, shade: rand() });
  }
  return trees;
}

// Share of the map above water, for the readout.
export function landShare(heights, seaLevel) {
  let land = 0;
  for (const h of heights) if (h > seaLevel) land++;
  return land / heights.length;
}
