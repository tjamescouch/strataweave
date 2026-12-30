# interactive-shader-authoring

live in-browser editing, symbolic partial differentiation, hot-swapped webgpu or webgl2 shader preview, and strip-streamed png/exr export of `.sel` differential surfaces.

## flow

1. reader selects one of the `12` [world-fabric](../components/world-fabric.md) views or edits `.sel` surface equations and `'[u]` / `'[v]` (or `'[x]` / `'[z]`) derivative definitions in the split-pane editor of [webgpu-fabric-studio](../components/webgpu-fabric-studio.md).
2. while typing is in progress, the status bar indicates it is waiting for typing to pause; `180` ms after the last key, the in-browser parser ([sel-parser](../components/sel-parser.md)) builds an immutable syntax tree.
3. the in-browser compiler ([symbolic-compiler](../components/symbolic-compiler.md)) expands `'[u]`, `'[v]`, `'[x]`, and `'[z]` binders symbolically into closed-form expressions for height `h` and its exact unit normals, adds a slider for each extra parameter, and warns about a declared gradient that is not the derivative.
4. [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) emits `fn sel_*` WGSL for WebGPU (or `#version 300 es` GLSL on WebGL2), compiles the shader module asynchronously, and hot-swaps the active `3`D PBR pipeline in place without resetting camera orbit state.
5. when the reader triggers map export (`256` to `4096` px), [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) renders scanline strips across `[0, 2 * pi)` (terrain: `2800` m square around the origin), checks that every texel is finite, downloads one file per chosen map, and says if they will show a seam.

## failure modes

- syntax error, undefined identifier, recursive call, division by zero literal, or unsupported binder during live editing: [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) marks the source stale, lists exact line-and-column diagnostics in the ARIA status list, refuses stale export ("Fix the source first"), and keeps the last valid GPU shader running uninterrupted.
- generated shader is rejected by the GPU driver: [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) aborts the swap, preserves the previous live shader pipeline, and surfaces the driver error inline.
- exported map produces `NaN` or `Inf` at any texel: the strip-stream finiteness guard aborts file creation immediately, reports the exact `(x, y)` non-finite texel coordinate, and saves no corrupted file.
- WebGPU adapter is absent at startup or lost mid-session (`device.lost`): [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) transitions automatically to the WebGL2 `#version 300 es` renderer and updates the backend badge without losing the user's `.sel` source or camera view; behind a half-finished edit it draws the last version that compiled, or the preset if that was in another view.
