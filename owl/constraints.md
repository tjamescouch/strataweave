# constraints

global stack, mathematical, code-generation, and licensing rules for strataweave.

## stack

- require Python `>= 3.10` with `numpy >= 1.24` as the sole runtime package dependency
- keep `Pillow` optional and scoped strictly to offline gallery plate rendering scripts (`src/scripts/`)
- license all `.sel` specifications, compiler code, generated shaders, and rendered plates under MIT

## pure selection calculus authoring

> author every procedural heightfield, weave, caustic potential, sky field, grass displacement, and architectural building surface in `files/sel/world_fabric.sel`, and derive every bump or terrain slope normal symbolically from `'[u]`, `'[v]`, `'[x]`, or `'[z]` binders rather than finite differences.

- keep all periodic UV weaves and architectural building surfaces strictly `2 * pi`-periodic by using only integer frequencies on `u` and `v`
- restrict `.sel` fabric primitives to operations with exact closed-form derivatives across every GPU and CPU target (`+`, `-`, `*`, `/`, integer or constant powers, `sin`, `cos`, `exp`, `sqrt`)

## multi-target lowering parity

- emit valid, self-contained functions prefixed with `sel_` for all five targets:
  - `cpp_metal`: `inline float sel_<name>(float ...)`
  - `webgl2_glsl`: `#version 300 es` with `precision highp float;` and `float sel_<name>(float ...)`
  - `webgpu_wgsl`: `fn sel_<name>(...: f32) -> f32`
  - `javascript_esm`: `export function sel_<name>(...)`
  - `numpy`: vectorized `np.*` callables in memory
- inline scalar numeric constants as floating-point literals with an explicit decimal point or exponent so WGSL, GLSL, and Metal never reject integer-float type mismatches
- expand `x^2` and `x^3` into direct multiplication rather than `pow()` calls so negative bases evaluate cleanly on IEEE and GPU shader targets

## verification

- run `PYTHONPATH=src python3 -m unittest discover -s test -v` on every change
- verify symbolic derivatives against central finite differences (`eps = 1e-6`), verify `2 * pi` periodicity to `< 1e-9`, and verify normal-map unit length (`||n||_2 = 1`) across all six biomes and all five architectural building surfaces
