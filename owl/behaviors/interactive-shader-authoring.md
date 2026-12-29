# interactive-shader-authoring

live in-browser editing, symbolic partial differentiation, and hot-swapped WebGPU or WebGL2 shader preview of `.sel` differential surfaces.

## flow

1. user selects a [world-fabric](../components/world-fabric.md) preset or edits a `.sel` surface equation and `'[u]` / `'[v]` (or `'[x]` / `'[z]`) derivative definitions in the split-pane editor of [webgpu-fabric-studio](../components/webgpu-fabric-studio.md). [not-implemented: zero-backend webgpu studio]
2. on each debounced edit, the in-browser compiler front-end applies [sel-parser](../components/sel-parser.md) rules to produce an immutable syntax tree and validate binder parenthesization. [not-implemented: zero-backend webgpu studio]
3. the in-browser symbolic differentiator applies [symbolic-compiler](../components/symbolic-compiler.md) rules on the fly, expanding `'[u]`, `'[v]`, `'[x]`, and `'[z]` binders into closed-form algebraic trees for height `h` and exact analytical unit normals `normalize(-dh_du * scale, -dh_dv * scale, 1)`. [not-implemented: zero-backend webgpu studio]
4. [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) emits `fn sel_*` WGSL for WebGPU (or `#version 300 es` GLSL on the WebGL2 fallback path), compiles the updated shader module asynchronously, and hot-swaps the active PBR material or terrain/skybox pipeline in place without reloading the page or resetting camera orbit state. [not-implemented: zero-backend webgpu studio]
5. when the user adjusts ARIA biome/surface controls or triggers export, [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) updates uniform buffers at 60 FPS or renders offscreen tileable `[0, 2 * pi)` buffers and streams client-side PNG or float32 EXR downloads for albedo, height, and analytical normal maps. [not-implemented: zero-backend webgpu studio]

## failure modes

- syntax error, unclosed `||` norm, `%` modulo typo, or ambiguous unparenthesized reduction span during live typing: [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) surfaces line-and-column diagnostics in the editor gutter and ARIA status bar while keeping the last valid GPU shader pipeline running uninterrupted. [not-implemented: zero-backend webgpu studio]
- non-differentiable construct, non-constant exponent, undefined identifier, or unsupported binder in `.sel` source: the symbolic compiler rejects the candidate AST cleanly with an inline diagnostic naming the unsupported expression and preserves the last valid compiled shader live. [not-implemented: zero-backend webgpu studio]
- WebGPU unavailable or adapter initialization refused by the browser: [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) falls back automatically to the WebGL2 `#version 300 es` pipeline at startup and indicates the active backend in the viewport HUD. [not-implemented: zero-backend webgpu studio]
- generated shader exceeds device instruction/uniform limits or fails driver compilation: [webgpu-fabric-studio](../components/webgpu-fabric-studio.md) aborts the pipeline swap, retains the previous live pipeline, and reports the GPU compilation message inline. [not-implemented: zero-backend webgpu studio]
