# symbolic-compiler

symbolic partial differentiator and multi-target scalar code generator for parsed selection calculus fabrics across python and browser javascript.

## state

- scalar constant table extracted from parameterless numeric definitions
- raw function table mapping function names to parameter lists and unexpanded syntax trees
- expanded function table mapping function names to closed-form gradient-free syntax trees
- in-memory vectorized callable registry

## capabilities

- inline helper function calls inside derivative bodies by substituting formal parameters with call arguments before differentiating
- expand first-order and nested higher-order `'[var]` gradient binders into exact closed-form algebraic trees via sum, difference, product, quotient, constant-power, and chain rules (`sin`, `cos`, `exp`, `sqrt`)
- fold trivial zero and unit identities (`0 + x`, `x - 0`, `0 * x`, `1 * x`) and expand small integer exponents (`x^2`, `x^3`) into direct multiplications
- detect and warn when a user-declared `_du` or `_dv` function disagrees numerically with the true symbolic partial derivative of its companion height function, and automatically expose extra user-declared scalar parameters as live UI sliders
- emit standalone `sel_<name>` source modules for five targets: C++/Metal inline functions, WebGL2 `#version 300 es` functions, WebGPU WGSL `fn` modules, JavaScript ES modules, and vectorized NumPy functions, verified numerically across Python, Node ES modules, and headless Chrome WebGPU/WebGL2 shaders
- symbolically differentiate non-constant exponents and integral/argmin binders [partial: symbolic differentiation supports +, -, *, /, constant numeric powers, user function calls, nested grad binders, and unary sin/cos/exp/sqrt; other operators or binders report a clean line-and-column diagnostic]
- optimize material parameters (`@`) via reverse-mode differentiation through the symbolic surface and PBR normal pipeline to fit a target height or normal photograph [not-implemented: inverse material parameter fitting (@) matching a reference normal/height photo via differentiable .sel rendering]

## interfaces

exposes:
- Python `CompiledSelFabric` (`call`, `emit_targets`) and precompiled `DEFAULT_FABRIC`
- browser ES module compiler (`viewer/compiler.mjs`, `viewer/link.mjs`) emitting WGSL, GLSL, downloadable JS modules, and diagnostic spans

depends on:
- [sel-parser](sel-parser.md)
- [world-fabric](world-fabric.md)

## invariants

- emitted target code contains zero unexpanded `'[var]` gradient binders, zero runtime finite-difference stencil calls, and zero `dFdx`/`dFdy`/`fwidth` screen-space derivative approximations
- every function defined in [world-fabric](world-fabric.md) evaluates to matching values across Python NumPy, JavaScript ES modules (`rtol <= 2e-6`), and WebGPU/WebGL2 GPU render targets
- symbolic derivatives agree with fourth-order central finite differences within `1e-6` relative tolerance across all declared terrain, weave, silk, caustic, and architectural surfaces
