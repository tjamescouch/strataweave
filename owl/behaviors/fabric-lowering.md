# fabric-lowering

compilation of a selection calculus surface file into closed-form multi-target functions with symbolically resolved derivatives.

## flow

1. [symbolic-compiler](../components/symbolic-compiler.md) reads the `.sel` source from [world-fabric](../components/world-fabric.md) and passes it to [sel-parser](../components/sel-parser.md).
2. [sel-parser](../components/sel-parser.md) tokenizes the text, resolves whitespace-sensitive operators and binder spans, and returns a list of immutable statement nodes.
3. [symbolic-compiler](../components/symbolic-compiler.md) partitions top-level definitions into scalar numeric constants and parameterized function definitions.
4. for each parameterized function, [symbolic-compiler](../components/symbolic-compiler.md) walks the expression tree bottom-up and expands every `'[var]` gradient binder by inlining called helper functions and applying symbolic differentiation rules, recursively differentiating nested gradient binders such as second-order laplacians.
5. [symbolic-compiler](../components/symbolic-compiler.md) lowers the resulting binder-free algebraic trees into vectorized Python functions for immediate host execution and emits `cpp_metal`, `webgl2_glsl`, `webgpu_wgsl`, and `javascript_esm` source bundles when `emit_targets()` is called.

## failure modes

- malformed `.sel` syntax or unclosed norm `||`: [sel-parser](../components/sel-parser.md) raises `ParseError` formatted with line number, column pointer, and offending source line.
- unparenthesized `+` or `-` inside a `sum`, `prod`, or `int` reduction body: [sel-parser](../components/sel-parser.md) refuses the ambiguous span with `ParseError` requiring explicit parentheses.
- `%` used as modulo instead of `mod(x, n)`: [sel-parser](../components/sel-parser.md) raises `ParseError` explaining that `%` is the softmin binder.
- unsupported operator, non-constant exponent, or non-`grad` binder inside symbolic differentiation or target lowering: [symbolic-compiler](../components/symbolic-compiler.md) raises `ValueError` naming the unsupported syntax tree node.
