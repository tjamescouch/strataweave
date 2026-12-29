# interactive-shader-authoring

live in-browser editing, symbolic partial differentiation, hot-swapped webgpu or webgl2 shader preview, and strip-streamed png/exr export of `.sel` differential surfaces.

## flow

1. reader selects one of the `12` [world-fabric](../components/world-fabric.md) views or edits `.sel` surface equations and `'[u]` / `'[v]` (or `'[x]` / `'[z]`) derivative definitions in the split-pane editor of [webgpu-fabric-studio](../components/webgpu-fabric-studio.md).
2. while typing is in progress, the status bar indicates it is waiting for typing to pause; once debounced, the in-browser parser ([sel-parser](../components/sel-parser.md)) builds an immutable syntax tree and checks binder parenthesization, duplicate definitions, and parameter lists.
3. the in-browser compiler ([symbolic-compiler](../components/symbolic-compiler.md)) expands `'[u]`, `'[v]`, `'[x]`, and `'[z]` binders symbolically into closed-form expressions for height `h` and exact OpenGL `+Y` unit normals `normalize(-dh_du * scale, -dh_dv * scale, 1)`, creating UI sliders for any extra scalar parameters and flagging warnings if a hand-written gradient disagrees with symbolic differentiation.
4. [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) emits `fn sel_*` WGSL for WebGPU (or `#version 300 es` GLSL on WebGL2), compiles the shader module asynchronously, and hot-swaps the active `3`D PBR pipeline in place without resetting camera orbit state.
5. when the reader triggers map export (`256` to `4096` px), [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) renders scanline strips across `[0, 2 * pi)` (reporting an explicit seam notice when exporting aperiodic silk or caustic manifolds), verifies every texel is finite, and streams downloadable `8`-bit RGBA PNG or `32`-bit float linear OpenEXR files for albedo, height, and OpenGL `+Y` normals.

## failure modes

- syntax error, undefined identifier, recursive call, division by zero literal, or unsupported binder during live editing: [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) marks the source stale, lists exact line-and-column diagnostics in the ARIA status list, refuses stale export ("Fix the source first"), and keeps the last valid GPU shader running uninterrupted.
- generated shader is rejected by the GPU driver: [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) aborts the swap, preserves the previous live shader pipeline, and surfaces the driver error inline.
- exported map produces `NaN` or `Inf` at any texel: the strip-stream finiteness guard aborts file creation immediately, reports the exact `(x, y)` non-finite texel coordinate, and saves no corrupted file.
- WebGPU adapter is absent at startup or lost mid-session (`device.lost`): [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) transitions automatically to the WebGL2 `#version 300 es` renderer and updates the backend badge without losing the user's `.sel` source or camera view.
