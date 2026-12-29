# symbolic-compiler

symbolic partial differentiator and multi-target scalar code generator for parsed selection calculus fabrics.

## state

- scalar constant table extracted from parameterless numeric definitions
- raw function table mapping function names to parameter lists and unexpanded syntax trees
- expanded function table mapping function names to closed-form gradient-free syntax trees
- in-memory vectorized numerical callable registry

## capabilities

- inline helper function calls inside derivative bodies by substituting formal parameters with call arguments before differentiating
- expand first-order and nested higher-order `'[var]` gradient binders into exact closed-form algebraic trees via sum, difference, product, quotient, constant-power, and chain rules (`sin`, `cos`, `exp`, `sqrt`)
- fold trivial zero and unit identities (`0 + x`, `x - 0`, `0 * x`, `1 * x`) and expand small integer exponents (`x^2`, `x^3`) into direct multiplications
- compile expanded functions into an in-memory vectorized numerical runtime callable by function name
- emit standalone source modules for five targets: C++/Metal inline functions, WebGL2 fragment/vertex functions, WebGPU functions, JavaScript ES modules, and vectorized Python functions
- symbolically differentiate arbitrary selection calculus binders and non-constant exponents [partial: symbolic differentiation supports +, -, *, /, constant numeric powers, user function calls, nested grad binders, and unary sin/cos/exp/sqrt; other operators or binders raise ValueError]
- verify numerical output parity across all five emitted targets in automated tests [partial: unit tests execute numerical finite-difference and periodicity checks on the vectorized Python target while verifying function presence and syntax headers structurally on the four emitted shader and JS targets]

## interfaces

exposes:
- `CompiledSelFabric(sel_path)` - parse, symbolically differentiate, and compile a `.sel` fabric file
- `DEFAULT_FABRIC` - precompiled default instance bound to [world-fabric](world-fabric.md)
- `CompiledSelFabric.call(fn_name, *args)` - evaluate any compiled function on scalar or array inputs
- `CompiledSelFabric.emit_targets()` - return target source strings keyed by `cpp_metal`, `webgl2_glsl`, `webgpu_wgsl`, and `javascript_esm`

depends on:
- [sel-parser](sel-parser.md)
- [world-fabric](world-fabric.md)

## invariants

- emitted target code contains zero unexpanded `'[var]` gradient binders and zero runtime finite-difference stencil calls
- every function defined in [world-fabric](world-fabric.md) is emitted under the `sel_<name>` symbol across all four text targets and registered in the numerical callable table
- symbolic derivatives agree with central finite differences (`eps = 1e-6`) within `1e-5` on `fbm_weave`, `1e-4` on `terrain_seeded`, and `1e-6` relative error across `400` random `(u, v)` points on every architectural building surface
