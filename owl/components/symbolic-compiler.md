# symbolic-compiler

symbolic partial differentiator and multi-target scalar code generator for parsed selection calculus fabrics across python and browser javascript.

## state

- scalar constant table extracted from parameterless numeric definitions
- raw function table mapping function names to parameter lists and unexpanded syntax trees
- expanded function table mapping function names to closed-form gradient-free syntax trees
- in-memory vectorized callable registry

## capabilities

- expand first-order and nested `'[var]` gradient binders into closed form by the sum, difference, product, quotient, constant-power, and chain rules
- resolve definitions in any order, and each name in this order: parameter or gradient variable first, constant second
- fold zero and unit identities (`0 + x`, `x - 0`, `0 * x`, `1 * x`)
- emit `sel_<name>` source for C++/Metal, WebGL2, WebGPU, and JavaScript, and evaluate in NumPy; the browser compiler emits WebGL2, WebGPU, and JavaScript
- compile and evaluate the emitted C++/Metal source in the tests [partial: a C++ compiler does, within the bounds of the [gpu](webgpu-fabric-studio.md#invariants); no Metal compiler has read it]
- differentiate a power whose exponent varies, and integral or argmin binders [not-implemented: refused by name; the supported operations are in [constraints](../constraints.md#pure-selection-calculus-authoring)]
- turn every scalar parameter that is not a coordinate, `phase`, `seed`, or `time` into a slider [partial: up to `1024`; the page refuses a surface with more]
- warn when a declared `<height>_du`, `_dv`, `_dx`, or `_dz` is not the derivative of its height [partial: an error confined to a very small region can be missed]
  - the two are compared at `1000` points spread over the ranges of the coordinates and parameters, to `1e-6` of the largest value of either
  - where `float64` overflows or loses digits, as in `exp(x) / (1 + exp(x))^2` for large `x`, both are worked out with a wider exponent and compared all the same; a value past the largest `float64` is held to `1e-6` of itself
  - a declared gradient that has no value where the derivative has one, such as the square root of a negative number, is wrong; a point where the derivative has no value is not compared
  - a point is not compared where a value cannot be worked out even so, such as `exp(exp(x))` for large `x`
- optimize material parameters (`@`) via reverse-mode differentiation through the symbolic surface and PBR normal pipeline to fit a target height or normal photograph [not-implemented: inverse material parameter fitting (@) matching a reference normal/height photo via differentiable .sel rendering]

## interfaces

exposes:
- Python `CompiledSelFabric` (`call`, `emit_targets`) and precompiled `DEFAULT_FABRIC`
- browser ES module compiler (`viewer/compiler.mjs`, `viewer/link.mjs`) emitting WGSL, GLSL, downloadable JS modules, and diagnostic spans

depends on:
- [sel-parser](sel-parser.md)
- [world-fabric](world-fabric.md)

## invariants

- a constant or gradient means the same inside a called function as in the definition it is written in, whatever the caller's names or arguments
- emitted code contains no `'[var]` binder, no finite-difference stencil, and no `dFdx`, `dFdy`, or `fwidth`
- every declared derivative agrees with a complex step within `1e-6` relative, value by value, and with fourth-order central differences within `1e-6` of the largest derivative
- each of the `61` functions of [world-fabric](world-fabric.md) has the same value in JavaScript as in NumPy, `rtol <= 2e-6`; agreement on the gpu is in [webgpu-fabric-studio](webgpu-fabric-studio.md#invariants)
- a constant reaches each target with all the precision the target holds
- both compilers refuse, by name and with the line and column: an unsupported operator, an undefined name, a wrong number of arguments, a repeated definition or parameter, a recursive definition, a literal division by zero, a varying exponent under a gradient, and any binder but the gradient
- both compilers accept the same programs [partial: only the browser takes an expression nested more than about `200` deep, such as a sum of `250` terms, and one that expands past `200,000` operations but shares most of them; only Python takes one past `60,000` distinct operations; each says so]
- both compilers refuse `'[k] f`, with the line, where `k` is not a parameter of the enclosing function
