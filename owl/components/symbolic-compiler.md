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
- compile and evaluate the emitted C++/Metal source in the tests [not-implemented: no test runs a C++ or Metal compiler]
- differentiate a power whose exponent varies, and integral or argmin binders [not-implemented: refused by name; the supported operations are in [constraints](../constraints.md#pure-selection-calculus-authoring)]
- turn every scalar parameter that is not a coordinate, `phase`, `seed`, or `time` into a slider [partial: up to `12`; the page refuses a surface with more]
- warn when a declared `<height>_du`, `_dv`, `_dx`, or `_dz` is not the derivative of its height [partial: the check compares simplified expressions, so a correct gradient written another way, `2*u + 2*v` for `(u + v)^2`, is also called wrong]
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
- every declared derivative agrees with fourth-order central differences within `1e-6` relative; the largest difference measured is `2e-10` of the largest slope and `9e-10` of the largest caustic laplacian [partial: checked only within `1e-6` of `max(1, largest derivative)`, because the finite difference loses its own precision where a slope is near zero; the tests leave out `caustic_curl_x` and `caustic_laplacian`]
- each of the `61` functions of [world-fabric](world-fabric.md) has the same value in JavaScript as in NumPy, `rtol <= 2e-6` [partial: holds only within `2e-6` of `max(1, largest value)`, because Python writes constants to `8` digits; value by value, `10` functions exceed it, `block_du` by up to `1e-3`]; agreement on the gpu is in [webgpu-fabric-studio](webgpu-fabric-studio.md#invariants)
- a constant reaches each target with all the precision the target holds [partial: Python writes `8` significant digits, which causes the difference above; the browser writes `9` in shaders and all of them in JavaScript]
- both compilers refuse, by name and with the line and column: an unsupported operator, an undefined name, a wrong number of arguments, a repeated definition or parameter, a recursive definition, a literal division by zero, a varying exponent under a gradient, and any binder but the gradient [partial: the browser does; Python refuses recursion, varying exponents, and binders without a line, keeps the last of two definitions, and meets the rest only as a raw Python error, some of them at the first call; outside a gradient it accepts operators such as `>>` and `and`]
- both compilers accept the same programs [partial: only the browser takes `k = 2.0 * 3.0` as a constant and differentiates `x^-2`; only Python takes other NumPy functions such as `tan`]
- both compilers refuse `'[k] f`, with the line, where `k` is not a parameter of the enclosing function [partial: the browser does; Python differentiates by the constant `k`, and gives `0` when there is none]
