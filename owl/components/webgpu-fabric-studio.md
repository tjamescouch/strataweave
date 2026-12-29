# webgpu-fabric-studio

zero-backend static browser workbench (`viewer/index.html`) for live `.sel` differential surface editing, 60 fps webgpu and webgl2 pbr preview, and scanline-strip png and openexr map export.

## state

- active `.sel` buffer loaded from [world-fabric](world-fabric.md) presets (`12` views spanning weaves, architectural materials, silk manifolds, spectral caustics, and continental terrain with atmospheric skybox) or user-authored differential equations, paired with line-and-column diagnostics and local storage persistence
- last known valid compiled shader bundle (`webgpu_wgsl` and `webgl2_glsl` `#version 300 es`) and active GPU render pipeline
- `3`D PBR orbit scene state covering camera orbit and zoom, directional light azimuth and elevation, normal scale, tiling factor, dynamic slow-machine resolution scaling (`0.75x` pixel budget under low frame rates), and live resolution/FPS/ms telemetry
- ARIA-labeled biome palette, architectural surface, seed, dynamic extra `.sel` parameter sliders, map channel checkboxes (`albedo`, `height`, `normal`), format selector (`PNG` `8`-bit RGBA vs. `OpenEXR` `32`-bit float), and export resolution (`256` to `4096` px)

## capabilities

- render a split-pane `.sel` source editor with instant preset switching, automatic slider generation for user-added scalar function parameters, and false-gradient warnings when a hand-written derivative disagrees with symbolic `'[u]` / `'[v]`
- compile scalar heightfields `h(u, v)` and exact analytical OpenGL `+Y` unit normals (`normalize(-h'[u] * scale, -h'[v] * scale, 1)`) client-side into WebGPU WGSL and WebGL2 `#version 300 es` shaders, hot-swapping the live `3`D PBR pipeline without resetting camera orbit state
- fall back automatically from WebGPU to WebGL2 both when `navigator.gpu` is absent at startup and mid-session if the WebGPU device is lost
- export albedo, raw/normalized height, and OpenGL `+Y` analytical normal maps up to `4096 x 4096` px client-side in scanline strips (`viewer/export.mjs`) as `8`-bit sRGB PNG (`0.5 + 0.5 * n` for normals) and uncompressed `32`-bit float linear OpenEXR without holding a full `4096` px float buffer in memory, refusing any export containing `NaN` or `Inf` texels [partial: aperiodic silk and caustic presets are not 2*pi-periodic in world_fabric.sel; the studio warns explicitly about the boundary seam upon export]
- bake and export looping time-varying `3`D `(u, v, t)` animated fabric, ocean wave, and spectral caustic flipbook sheets or WebM video clips directly in the browser [not-implemented: time-varying 3D (u, v, t) animated fabric & ocean caustic flipbook/WebM export]
- fit `.sel` surface parameters (`@`) directly in the studio against a user-dropped reference normal or height photograph via WebGPU gradient descent [not-implemented: inverse material parameter fitting (@) matching a reference normal/height photo via differentiable .sel rendering]

## interfaces

exposes:
- static zero-backend web application at `viewer/index.html` deployable to GitHub Pages with zero external network URLs
- client-side `.sel` compiler, downloadable standalone ES module exporter, and scanline-strip `.png` and `.exr` PBR map writers

depends on:
- [world-fabric](world-fabric.md)
- [sel-parser](sel-parser.md)
- [symbolic-compiler](symbolic-compiler.md)
- [texture-synthesizer](texture-synthesizer.md)

## invariants

- makes zero external HTTP requests after static page load and bundles `viewer/world_fabric.sel` byte-identical to `files/sel/world_fabric.sel`
- prefers WebGPU and transitions seamlessly to WebGL2 on missing adapter or `device.lost`, producing matching heights, derivatives, and OpenGL `+Y` unit normals (`||n||_2 = 1` within `1e-4`, `n.z > 0`) across both backends and Python synthesis
- evaluates surface normals exclusively from symbolically differentiated `'[u]`, `'[v]`, `'[x]`, and `'[z]` expressions with zero `dFdx`/`dFdy` screen-space approximations
- exported `256` to `4096` px PNG and OpenEXR maps match Python synthesis within `<= 1` 8-bit quantization step on albedo, `<= 2e-4` on EXR height, and `<= 1e-3` on EXR OpenGL `+Y` unit normals, with zero `NaN` or `Inf` texels
