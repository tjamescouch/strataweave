# constraints

global stack, mathematical, normal-convention, code-generation, and licensing rules for strataweave.

## stack

- require Python `>= 3.10` with `numpy >= 1.24` as the sole Python runtime package dependency
- keep `Pillow` optional and scoped strictly to offline gallery plate rendering scripts (`src/scripts/`)
- license all `.sel` specifications, compiler code, generated shaders, and rendered plates under MIT (`LICENSE`)

## pure selection calculus authoring and OpenGL `+Y` normal convention

> author every procedural heightfield, weave, caustic potential, sky field, grass displacement, and architectural building surface in `files/sel/world_fabric.sel` (`viewer/world_fabric.sel`), and derive every bump or terrain slope normal symbolically from `'[u]`, `'[v]`, `'[x]`, or `'[z]` binders rather than finite differences or screen-space `dFdx`/`dFdy` instructions.

- construct all tangent-space normal maps in the right-handed OpenGL (`+Y` up, `+Z` outward) convention `normalize(-dh/du * scale, -dh/dv * scale, 1)` across Python, WebGPU WGSL, WebGL2 GLSL, PNG (`0.5 + 0.5 * n`), and float32 OpenEXR exports
- keep all periodic UV weaves and architectural building surfaces strictly `2 * pi`-periodic by using only integer angular frequencies on `u` and `v`
- restrict `.sel` fabric primitives to operations with exact closed-form derivatives across every GPU and CPU target (`+`, `-`, `*`, `/`, constant numeric powers, `sin`, `cos`, `exp`, `sqrt`)

## multi-target lowering parity

- emit valid, self-contained functions prefixed with `sel_` for all five targets:
  - `cpp_metal`: `inline float sel_<name>(float ...)`
  - `webgl2_glsl`: `#version 300 es` with `precision highp float;` and `float sel_<name>(float ...)`
  - `webgpu_wgsl`: `fn sel_<name>(...: f32) -> f32`
  - `javascript_esm`: `export function sel_<name>(...)`
  - `numpy`: vectorized `np.*` callables in memory
- inline scalar numeric constants as floating-point literals with an explicit decimal point or exponent so WGSL, GLSL, and Metal never reject integer-float type mismatches
- expand `x^2` and `x^3` into direct multiplication rather than `pow()` calls so negative bases evaluate cleanly on IEEE and GPU shader targets

## zero-backend browser studio and deployment

- deploy the interactive studio as a self-contained static bundle rooted at `viewer/index.html` on GitHub Pages with zero external HTTP dependencies, zero runtime servers, and zero server-side compilation
- execute `.sel` parsing, symbolic differentiation, shader emission, `3`D PBR rendering, and scanline-strip `8`-bit PNG / `32`-bit float OpenEXR map export strictly client-side in browser JavaScript
- target WebGPU (`webgpu_wgsl`) first whenever a compatible adapter is present, and fall back automatically to WebGL2 (`webgl2_glsl`, `#version 300 es`) at startup or upon GPU device loss while preserving identical analytical OpenGL `+Y` unit normals
- provide keyboard-accessible ARIA controls (`role`, `aria-label`, `aria-valuetext`, live `status` regions) for preset switching, extra user-declared `.sel` parameter sliders, orbit camera controls, and live compilation diagnostics

## verification

- run `PYTHONPATH=src python3 -m unittest discover -s test -v` on every change
- verify symbolic derivatives against central finite differences, verify `2 * pi` periodicity to `< 1e-9`, verify JavaScript-vs-Python AST and numerical value parity across all functions of `world_fabric.sel`, and verify OpenGL `+Y` normal-map unit length (`||n||_2 = 1`, `n.z > 0`) across Python synthesis and real headless Chrome WebGPU/WebGL2 PNG and OpenEXR exports
