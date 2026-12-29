# sel-parser

lexical scanner and pratt parser that transforms selection calculus source text into immutable syntax trees.

## state

- token stream with line, column, whitespace-adjacency (`space_before`, `glued_next`), and delimiter context
- frozen syntax tree node definitions for literals, identifiers, unary and binary operators, function calls, juxtaposition, norms, lambdas, binders, and top-level definitions

## capabilities

- tokenize selection calculus source text and format line-and-column syntax diagnostics
- resolve whitespace-sensitive prefix and infix constructs including glued calls `f(x)`, spaced juxtaposition `f x`, negated arguments `f -x`, nested norms `||x||`, postfix derivatives `u'`, and bracketed binders (`'[x]`, `+[i]`, `@[u]`)
- reject ambiguous unparenthesized additive bodies inside multiplicative or summation reductions (`+[i]`, `*[i]`, `int[x]`) and emit warnings when an unparenthesized `'[x]` gradient binder spans `+` or `-`
- prefer an external upstream selection calculus parser package when present on the host path and fall back to the bundled parser seamlessly
- lower full selection calculus tensor, recurrence, module, and solver-strategy constructs [partial: bundled AST parses the full grammar, while StrataWeave lowering consumes only scalar constants and pure scalar function definitions]

## interfaces

exposes:
- `parse(source)` - parse a multi-statement program into a list of immutable statement nodes
- `parse_expr(source)` - parse a single expression into an immutable expression tree
- `nodes` - immutable value-comparable syntax tree node classes

depends on:
- source definitions from [world-fabric](world-fabric.md)

## invariants

- all syntax tree nodes are immutable and compare equal by structural value
- parsing never mutates source files or evaluates target code
