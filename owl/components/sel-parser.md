# sel-parser

lexical scanner and pratt parser transforming selection calculus source text into value-comparable immutable syntax trees across python and browser javascript.

## state

- token stream carrying line, column, whitespace-adjacency, and delimiter context
- immutable syntax tree node structures for literals, identifiers, unary and binary operators, function calls, juxtaposition, norms, lambdas, binders, and top-level definitions

## capabilities

- tokenize Selection Calculus source text and format line-and-column syntax diagnostics across identical Python (`strataweave._sel_ast`) and browser ES module (`viewer/sel.mjs`) implementations
- resolve whitespace-sensitive prefix and infix constructs including glued calls `f(x)`, spaced juxtaposition `f x`, negated arguments `f -x`, nested norms `||x||`, postfix derivatives `u'`, and bracketed binders (`'[x]`, `+[i]`, `@[u]`)
- reject ambiguous unparenthesized additive bodies inside multiplicative or summation reductions (`+[i]`, `*[i]`, `int[x]`) and warn when an unparenthesized `'[x]` gradient binder spans `+` or `-`
- prefer an external upstream `sel` parser package when installed in Python and fall back to the bundled parser
- lower tensor, recurrence, module, and `@` solver-strategy constructs into surface shaders [partial: parser produces full Selection Calculus ASTs across all binder forms, while surface shader lowering consumes scalar constants and pure scalar function definitions]

## interfaces

exposes:
- multi-statement program parser and single-expression parser returning immutable value-comparable syntax tree nodes in both Python and browser ES modules

depends on:
- source definitions from [world-fabric](world-fabric.md)

## invariants

- Python and browser JavaScript parsers produce structurally identical ASTs and refuse the same programs, over `world_fabric.sel` and the `73` expressions of the test corpus
- parsing never mutates source files or evaluates target code
