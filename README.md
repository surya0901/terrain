# Islands

**[Live demo](https://surya0901.github.io/terrain/)**

Type any word and an island comes up out of the sea. The same word always makes the same island, with the same trees and the same weather, so you can send somebody theirs as a link.

![The word velvet over an island of pink trees](docs/island.jpg)

```
npm install
npm run dev
npm test
```

Click the word to change it. Drag to look around, scroll to get closer. The sliders change how rough the land is and how high the sea is.

The [Codédex three.js tutorial](https://www.codedex.io/projects/build-an-interactive-3d-model-with-threejs) loads a ready-made model file and puts orbit controls on it. Here there is no model file. The geometry is generated in code from noise, in a module that does not import three.js at all.

## From a word to an island

All of this is in [`src/terrain.js`](src/terrain.js).

1. **Seed.** The text is hashed to a number, which seeds a random generator.
2. **Noise.** Random values are placed on a grid and blended smoothly between grid points. The blend uses a smoothstep curve, which has zero slope at each grid point. With plain linear blending you can see the grid as creases in the land. A test measures the slope at a grid line to check it is flat.
3. **Layers.** Five copies of that noise are added together, each with twice the detail and half the strength of the last. The first gives the mountains, the last gives the bumps. The roughness slider changes how much the fine layers count.
4. **Island mask.** Noise on its own runs off the edge of the map mid-hill. A value that grows with distance from the centre is subtracted, which pushes every border under water. A test checks all four edges of five different seeds.
5. **Triangles.** The height grid becomes 18,432 triangles, coloured by height above the water line: sand, grass, forest, rock, snow.
6. **Trees.** Up to 520 of them, on grass and forest that is not too steep, in patches picked by a second noise. A test checks that none of them stand in the sea.

## The sea and the weather

The sea reads the same height grid as the land, as a texture, so it knows how deep it is at every point. Shallow water is lighter, and the white lines are at equal depths and move towards the shore. Because it is the real depth, the foam closes in by itself while an island sinks.

The word also picks one of four seasons in [`src/seasons.js`](src/seasons.js), each a list of colours and a place for the sun. The light, the sky and the sea fade from one to the next.

## Why it looks faceted

Normally neighbouring triangles share their corner vertices, the renderer averages the surrounding faces at each corner, and the surface looks smooth. Here every triangle gets its own three vertices, so each face has one direction and one colour. That costs six vertices per grid cell instead of about one, and it is what gives the low-poly look.

The colour bands are measured from the water line, not from zero. Raise the sea and the beach moves up with it.

## Renderer details

- **GPU memory is freed on every rebuild.** Geometry lives on the graphics card, where JavaScript's garbage collector cannot see it. The old geometry is disposed before a new one is assigned. In the browser test, four rebuilds left the geometry count unchanged.
- **Pixel ratio is capped at 2.** Phones report 3 or more, and rendering nine times the pixels is slow for little gain.
- **Triangle winding is tested.** If the corners of a triangle are listed in the wrong order it faces downward and disappears from above. A test computes every face's normal and checks it points up.
- **The camera cannot go under the sea**, and auto rotation is off for anyone with reduced motion turned on.

![The word comet over a snowy island at dusk](docs/island-2.jpg)

## Layout

```
src/terrain.js   noise, layering, island mask, mesh building. No three.js.
src/main.js      scene, lights, camera, controls, sliders
src/seasons.js   the colours of each season
test/            13 tests on the generator, run in Node
```
