# constraints

global stack, mathematical, map-layout, code-generation, and licensing rules for strataweave.

## stack

- require Python `>= 3.10` with `numpy >= 1.24` as the sole Python runtime package dependency
- keep `Pillow` optional and scoped strictly to offline gallery plate rendering scripts (`src/scripts/`)
- license all `.sel` specifications, compiler code, generated shaders, and rendered plates under MIT (`LICENSE`)

## pure selection calculus authoring

> author every procedural heightfield, weave, caustic potential, sky field, grass displacement, and architectural building surface in `files/sel/world_fabric.sel` (`viewer/world_fabric.sel`), and derive every bump or terrain slope normal symbolically from `'[u]`, `'[v]`, `'[x]`, or `'[z]` binders rather than finite differences or screen-space `dFdx`/`dFdy` instructions.

- keep all periodic UV weaves and architectural building surfaces strictly `2 * pi`-periodic by using only integer angular frequencies on `u` and `v`
- restrict `.sel` fabric primitives to operations with exact closed-form derivatives across every GPU and CPU target (`+`, `-`, `*`, `/`, constant numeric powers, `sin`, `cos`, `exp`, `sqrt`)

## maps

- texel `(column, row)` of an `n` px map samples `u = 2 * pi * column / n` and `v = 2 * pi * row / n`, so opposite edges meet without a repeated texel; row `0` is the top of the image
- a surface of `u` and `v` turns its seed into the phase `(seed mod 997) * 0.173`, in Python and in the browser; terrain and sky use the seed itself
- a tangent-space normal is `normalize(-dh/du * scale, -dh/dv * scale, 1)` in the directions of `u` and `v`, with scale `1/16` for building surfaces, `1` for biome weaves and terrain, `0.52` for silk, and `0.3` for caustics
- normal maps follow the OpenGL (`+Y` up, `+Z` outward) convention: green is brighter where the surface faces the top of the image [not-implemented: green is brighter where it faces the bottom, the DirectX convention, because `v` grows downwards; the fix negates green and leaves the rows of every map as they are]

## multi-target lowering parity

- emit valid, self-contained functions prefixed with `sel_` for all five targets [partial: the `cpp_metal` text includes no math header, so it compiles only after the caller adds one and opens its namespace]:
  - `cpp_metal`: `inline float sel_<name>(float ...)`
  - `webgl2_glsl`: `#version 300 es` with `precision highp float;` and `float sel_<name>(float ...)`
  - `webgpu_wgsl`: `fn sel_<name>(...: f32) -> f32`
  - `javascript_esm`: `export function sel_<name>(...)`
  - `numpy`: vectorized `np.*` callables in memory
- inline scalar numeric constants as floating-point literals with an explicit decimal point or exponent so WGSL, GLSL, and Metal never reject integer-float type mismatches
- expand every whole power into multiplication, so a negative base has a value on every GPU [partial: the browser does up to `1024`; Python expands only `x^2` and `x^3`]

## zero-backend browser studio and deployment

- deploy the interactive studio as a self-contained static bundle rooted at `viewer/index.html` on GitHub Pages with zero external HTTP dependencies, zero runtime servers, and zero server-side compilation
- execute `.sel` parsing, symbolic differentiation, shader emission, `3`D PBR rendering, and scanline-strip `8`-bit PNG / `32`-bit float OpenEXR map export strictly client-side in browser JavaScript
- target WebGPU (`webgpu_wgsl`) first whenever a compatible adapter is present, and fall back automatically to WebGL2 (`webgl2_glsl`, `#version 300 es`) at startup or upon GPU device loss with the same formulas
- provide keyboard-accessible ARIA controls (`role`, `aria-label`, `aria-valuetext`, live `status` regions) for preset switching, extra user-declared `.sel` parameter sliders, orbit camera controls, and live compilation diagnostics

## verification

- run `PYTHONPATH=src python3 -m unittest discover -s test -v` on every change; on GitHub a missing browser, node, or WebGPU adapter fails the run instead of skipping it
- check derivatives, periodicity, unit normals, JavaScript against Python, and the shaders and exported files of a real Chrome on both WebGPU and WebGL2, to the bounds stated in [symbolic-compiler](components/symbolic-compiler.md#invariants), [world-fabric](components/world-fabric.md#invariants), [texture-synthesizer](components/texture-synthesizer.md#invariants), and [webgpu-fabric-studio](components/webgpu-fabric-studio.md#invariants)
