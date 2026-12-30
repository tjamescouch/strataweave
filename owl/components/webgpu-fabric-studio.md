# webgpu-fabric-studio

zero-backend static browser workbench (`viewer/index.html`) for live `.sel` differential surface editing, webgpu and webgl2 pbr preview, and scanline-strip png and openexr map export.

## state

- active `.sel` buffer for each of `12` presets spanning weaves, architectural materials, silk manifolds, spectral caustics, terrain with atmospheric skybox, and the reader's own surface, with line-and-column diagnostics
- the reader's edits, kept when the preset changes and when the page is reloaded [partial: lost on reload; nothing is stored]
- last source that compiled and the gpu pipeline drawn from it
- camera orbit and zoom, light azimuth and elevation, normal scale, tiling factor, and measured resolution, fps, and ms
- ARIA-labeled controls for biome palette, architectural surface, seed, extra `.sel` parameters, chosen maps (`albedo`, `height`, `normal`), format (`PNG` or `OpenEXR`), and size (`256`, `512`, `1024`, `2048`, or `4096` px)

## capabilities

- edit `.sel` source beside its picture, with instant preset switching and the sliders and gradient warnings of [symbolic-compiler](symbolic-compiler.md)
- compile a heightfield and its exact normals in the browser and swap the picture without moving the camera
- draw every view at `60` fps or better at `1714 x 1056` [partial: measured only on an Apple M3 Ultra, where a `1920 x 1080` frame takes at most `6` ms on either backend]
- draw to a `0.75x` pixel budget when the picture stays under `48` fps for `1.25` s and a frame takes over `12` ms to draw [partial: the page takes `75%` of each side, about `56%` of the pixels, and if still slow `50%` of each side, `25%` of the pixels]
- run in every browser that has WebGPU or WebGL2 [partial: only Chrome has been tried]
- export albedo, height, and normal maps in strips of at most `256` rows, so a `4096` px map is never held whole as floats
- export a silk or caustic map that tiles [partial: these surfaces are not `2 * pi`-periodic in the `.sel`; the page says there is a seam]
- say when any other exported map does not tile [partial: the notice appears when opposite edges differ by more than `1e-6` of the height range, as at a frequency of `1.25`, but never for terrain, which does not tile either]
- bake and export looping time-varying `3`D `(u, v, t)` animated fabric, ocean wave, and spectral caustic flipbook sheets or WebM video clips directly in the browser [not-implemented: time-varying 3D (u, v, t) animated fabric & ocean caustic flipbook/WebM export]
- fit `.sel` surface parameters (`@`) directly in the studio against a user-dropped reference normal or height photograph via WebGPU gradient descent [not-implemented: inverse material parameter fitting (@) matching a reference normal/height photo via differentiable .sel rendering]

## interfaces

exposes:
- static web application at `viewer/index.html`; `?preset=` picks the first view and `?backend=webgl2` skips WebGPU
- downloadable WGSL, GLSL, and JavaScript source of the open `.sel` buffer
- `.png` maps: `8`-bit RGBA rounded to the nearest step, alpha `255`
  - albedo in sRGB; normal as `0.5 + 0.5 * n`, with green signed as in [constraints](../constraints.md#maps)
  - height stretched so its lowest value is `0` and its highest `255`, with that range written in the file
- `.exr` maps: uncompressed `32`-bit float
  - albedo in linear RGB; normal as `n` itself, in RGB, with green signed as in [constraints](../constraints.md#maps)
  - height as the raw value, in the single channel `Y`

depends on:
- [world-fabric](world-fabric.md)
- [sel-parser](sel-parser.md)
- [symbolic-compiler](symbolic-compiler.md)
- [texture-synthesizer](texture-synthesizer.md)

## invariants

- makes no request outside its own files, and `viewer/world_fabric.sel` is `files/sel/world_fabric.sel` byte for byte
- normals come from the derivative of the height, even where the source declares a different gradient
- WebGPU and WebGL2 each agree with Python within these bounds, on every built-in surface:

| value | bound | largest measured |
|-------|-------|------------------|
| height | `2e-4` of `max(1, largest height)` | `2e-5`; on terrain, `3e-4` m of `255` m |
| slope, caustic laplacian | the larger of `2e-3` and `2e-4` of the largest | `1.3e-3`, on the glass seams |
| normal, each component | `1e-3` | `8e-5` |
| normal length | `1` within `1e-5`, `z > 0` | `2e-7` |

- WebGPU and WebGL2 on one gpu agree within `2e-5` in height and slope [partial: measured on an Apple M3 Ultra; no test compares them directly]
- every other function of [world-fabric](world-fabric.md) agrees with Python on the gpu within the same bounds [partial: strata, tone, and rust are checked only through exported albedo; water, sky, and grass sway are not checked]
- at frequency `1`, phase `0`, and normal scale `1`, an exported map of `256` to `4096` px equals the one from [texture-synthesizer](texture-synthesizer.md): albedo within `1` step of `255`, EXR height within `2e-4`, EXR normal within `1e-3`, and PNG normal and height within `0.7` step [partial: the tests cover the desert weave, `concrete`, `corrugated`, and `glass` at `256` px, and only the `concrete` height above that]
- frequency, phase, normal scale, and seed change an exported map; tiling, relief, and shape do not
- a file names what it takes to make it again [partial: a PNG names the surface, seed, and phase, but not frequency, normal scale, or extra parameters; an EXR names nothing]
- a map with a `NaN` or infinite texel is never saved
