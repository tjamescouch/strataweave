# webgpu-fabric-studio

zero-backend static browser workbench for live `.sel` differential surface editing, 60 FPS GPU shader preview, and client-side PBR map export.

## state

- active `.sel` buffer loaded from [world-fabric](world-fabric.md) presets or user-authored differential surface definitions, paired with inline diagnostic markers [not-implemented: zero-backend webgpu studio]
- last known valid compiled shader bundle (`webgpu_wgsl` `fn sel_*` and `webgl2_glsl` `#version 300 es`) and active GPU render pipeline [not-implemented: zero-backend webgpu studio]
- 3D PBR orbit scene state covering active surface mode (silk manifolds, architectural weaves, thin-film spectral caustics, or continental terrain with equirectangular atmospheric skybox), camera orbit/zoom, directional light rig, and frame-time telemetry [not-implemented: zero-backend webgpu studio]
- ARIA-labeled biome palette, architectural surface, seed, frequency/phase, and export resolution parameters (`256` to `4096` px) [not-implemented: zero-backend webgpu studio]

## capabilities

- render a split-pane `.sel` source editor with instant preset switching across [world-fabric](world-fabric.md) manifolds, caustics, architectural weaves, continental terrain, and sky fields [not-implemented: zero-backend webgpu studio]
- run in-browser JS/WASM `.sel` parsing and symbolic partial differentiation to lower scalar heightfields `h(u, v)` and exact analytical `-grad h` unit normals (`normalize(-h'[u], -h'[v], 1)`) directly into WebGPU WGSL (`fn sel_*`) and WebGL2 GLSL (`#version 300 es`) shaders [not-implemented: zero-backend webgpu studio]
- drive a 60 FPS 3D PBR orbit viewport previewing thin-film silk manifolds, periodic architectural weaves, symplectic curl/laplacian spectral caustics, and seeded continental terrain under a live Rayleigh, cloud, and polar aurora skybox [not-implemented: zero-backend webgpu studio]
- expose keyboard-accessible ARIA parameter controls for biome palettes, architectural surface specs, seed, light azimuth/elevation, normal scale, and tiling factor [not-implemented: zero-backend webgpu studio]
- export seamless tileable albedo, scalar height, and analytical unit normal maps client-side as downloadable PNG (`8`-bit RGBA) and EXR (`32`-bit float) files without server round-trips [not-implemented: zero-backend webgpu studio]

## interfaces

exposes:
- `viewer/index.html` - static GitHub Pages entry point for the zero-backend browser studio [not-implemented: zero-backend webgpu studio]
- client-side `.sel` compiler bridge emitting `webgpu_wgsl` and `webgl2_glsl` modules and downloadable `.png` / `.exr` texture blobs [not-implemented: zero-backend webgpu studio]

depends on:
- [world-fabric](world-fabric.md)
- [sel-parser](sel-parser.md)
- [symbolic-compiler](symbolic-compiler.md)
- [texture-synthesizer](texture-synthesizer.md)

## invariants

- executes with zero backend requests after static asset load on GitHub Pages [not-implemented: zero-backend webgpu studio]
- prefers WebGPU (`navigator.gpu`) and falls back transparently to WebGL2 (`#version 300 es`) when WebGPU is unavailable, preserving identical analytical normal formulas across both backends [not-implemented: zero-backend webgpu studio]
- evaluates surface normals solely from symbolically differentiated `'[u]`, `'[v]`, `'[x]`, and `'[z]` expressions with zero `dFdx`/`dFdy` screen-space derivative approximations or finite-difference texture taps [not-implemented: zero-backend webgpu studio]
- exported periodic UV maps sample `[0, 2 * pi)` without duplicate boundary texels, yield unit-length tangent normals (`||n||_2 = 1` within `1e-4`, `n.z > 0`), and contain no `NaN` or `Inf` texels [not-implemented: zero-backend webgpu studio]
