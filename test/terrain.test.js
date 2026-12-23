import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANDS, bandFor, buildMesh, fbm, hashString, heightmap, landShare, makeNoise, plant } from '../src/terrain.js';

test('noise is deterministic, in range, and different per seed', () => {
  const a = makeNoise(1);
  const b = makeNoise(1);
  const c = makeNoise(2);
  let differs = false;
  for (let i = 0; i < 500; i++) {
    const x = i * 0.137;
    const y = i * 0.071;
    assert.equal(a(x, y), b(x, y));
    assert.ok(a(x, y) >= 0 && a(x, y) <= 1);
    if (a(x, y) !== c(x, y)) differs = true;
  }
  assert.ok(differs);
});

test('noise is continuous: a tiny step never causes a jump', () => {
  const noise = makeNoise(7);
  for (let i = 0; i < 2000; i++) {
    const x = i * 0.0131;
    assert.ok(Math.abs(noise(x + 0.001, 3.3) - noise(x, 3.3)) < 0.01);
  }
  // Including across a grid line, where naive implementations have a seam.
  assert.ok(Math.abs(noise(4.9999, 2.5) - noise(5.0001, 2.5)) < 0.001);
});

test('noise is flat at grid points, which is what hides the grid', () => {
  const noise = makeNoise(3);
  const slope = Math.abs(noise(6.001, 2.4) - noise(6, 2.4)) / 0.001;
  const midSlope = Math.abs(noise(6.501, 2.4) - noise(6.5, 2.4)) / 0.001;
  assert.ok(slope < 0.01, `slope at a grid line was ${slope}`);
  assert.ok(midSlope > slope);
});

test('fbm stays in 0..1 and more roughness means more fine detail', () => {
  const noise = makeNoise(5);
  const wiggle = (roughness) => {
    let total = 0;
    for (let i = 0; i < 400; i++) total += Math.abs(fbm(noise, i * 0.02 + 0.01, 1.7, 6, roughness) - fbm(noise, i * 0.02, 1.7, 6, roughness));
    return total;
  };
  for (let i = 0; i < 300; i++) {
    const value = fbm(noise, i * 0.09, i * 0.05);
    assert.ok(value >= 0 && value <= 1);
  }
  assert.ok(wiggle(0.75) > wiggle(0.3));
});

test('one octave of fbm is just the noise', () => {
  const noise = makeNoise(9);
  assert.equal(fbm(noise, 1.3, 2.9, 1), noise(1.3, 2.9));
});

test('same seed, same island', () => {
  assert.deepEqual(heightmap({ seed: 42, size: 24 }), heightmap({ seed: 42, size: 24 }));
  assert.notDeepEqual(heightmap({ seed: 42, size: 24 }), heightmap({ seed: 43, size: 24 }));
});

test('every island is surrounded by sea', () => {
  for (const seed of [1, 2, 3, 99, 12345]) {
    const size = 32;
    const heights = heightmap({ seed, size });
    const n = size + 1;
    assert.equal(heights.length, n * n);
    for (let i = 0; i < n; i++) {
      for (const index of [i, (n - 1) * n + i, i * n, i * n + n - 1]) {
        assert.ok(heights[index] < 0.12, `seed ${seed}: border point is ${heights[index]}`);
      }
    }
    assert.ok(heights.every((h) => h >= 0 && h <= 1));
    const share = landShare(heights, 0.18);
    assert.ok(share > 0.08 && share < 0.75, `seed ${seed}: ${Math.round(share * 100)}% land`);
  }
});

test('mesh has two triangles per cell and nine numbers per triangle', () => {
  const size = 8;
  const mesh = buildMesh(heightmap({ seed: 4, size }), size);
  assert.equal(mesh.triangles, size * size * 2);
  assert.equal(mesh.positions.length, mesh.triangles * 9);
  assert.equal(mesh.bands.length, mesh.triangles);
  assert.ok(!mesh.positions.some(Number.isNaN));
});

test('every triangle faces upward', () => {
  const size = 16;
  const { positions, triangles } = buildMesh(heightmap({ seed: 11, size }), size);
  for (let t = 0; t < triangles; t++) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = positions.subarray(t * 9, t * 9 + 9);
    // y component of the cross product of two edges = the face normal's up component.
    const up = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    assert.ok(up > 0, `triangle ${t} faces down`);
    void ay; void by; void cy;
  }
});

test('mesh spans the requested width and height', () => {
  const size = 12;
  const flat = new Float32Array((size + 1) ** 2).fill(1);
  const { positions } = buildMesh(flat, size, { width: 10, peak: 3 });
  const xs = [];
  const ys = [];
  for (let i = 0; i < positions.length; i += 3) {
    xs.push(positions[i]);
    ys.push(positions[i + 1]);
  }
  assert.equal(Math.min(...xs), -5);
  assert.equal(Math.max(...xs), 5);
  assert.ok(ys.every((y) => y === 3));
});

test('colour bands follow height above the water line', () => {
  assert.equal(bandFor(0.1, 0.18).name, 'seabed');
  assert.equal(bandFor(0.19, 0.18).name, 'sand');
  assert.equal(bandFor(0.99, 0.18).name, 'snow');
  // Raising the sea keeps a beach at the new shoreline.
  assert.equal(bandFor(0.41, 0.4).name, 'sand');
  const order = [0.05, 0.2, 0.5, 0.7, 0.95].map((h) => bandFor(h, 0).name);
  assert.deepEqual(order, BANDS.map((b) => b.name));
});

test('string seeds hash consistently', () => {
  assert.equal(hashString('edison'), hashString('edison'));
  assert.notEqual(hashString('edison'), hashString('Edison'));
  assert.ok(Number.isInteger(hashString('')) && hashString('') >= 0);
});

test('trees stand on grass or forest, and the same seed plants the same ones', () => {
  const seed = hashString('monsoon');
  const heights = heightmap({ seed });
  const trees = plant(heights, 96, { seed });
  assert.ok(trees.length > 50);
  assert.deepEqual(trees, plant(heights, 96, { seed }));
  for (const tree of trees) assert.ok(['grass', 'forest'].includes(bandFor(tree.height, 0.18).name));
  // Raise the sea and the ones that would be standing in water are gone.
  for (const tree of plant(heights, 96, { seed, seaLevel: 0.4 })) assert.ok(tree.height > 0.4);
});
