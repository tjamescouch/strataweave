"""StrataWeave: Pure-.sel Procedural Texture, Bump Normal, Skybox & Terrain Fabric Compiler."""
from __future__ import annotations

from dataclasses import dataclass, fields, is_dataclass, replace
import math
from pathlib import Path
import re
import sys
from typing import Callable, Iterator, NoReturn
import warnings
import numpy as np

# Locate official Selection Calculus parser (`sel-native/src`)
_HERE = Path(__file__).resolve()
_REPO_ROOT = _HERE.parents[2]
_SEL_NATIVE = _REPO_ROOT.parent / "sel-native" / "src"
if _SEL_NATIVE.is_dir() and str(_SEL_NATIVE) not in sys.path:
    sys.path.insert(0, str(_SEL_NATIVE))

try:
    import sel  # type: ignore  # noqa: E402
    from sel import nodes as N  # type: ignore  # noqa: E402
except ImportError:
    from . import _sel_ast as sel  # type: ignore  # noqa: E402
    from ._sel_ast import nodes as N  # type: ignore  # noqa: E402
from . import _sel_ast as _bundled  # noqa: E402
from ._sel_ast.lexer import format_error  # noqa: E402

_WORLD_CANDS = [
    _REPO_ROOT / "files" / "sel" / "world_fabric.sel",
    _REPO_ROOT / "sel" / "world_fabric.sel",
]
WORLD_FABRIC_SEL_PATH = next((p for p in _WORLD_CANDS if p.is_file()), _WORLD_CANDS[0])


@dataclass(frozen=True)
class BiomePalette:
    key: str
    label: str
    sky_zenith: tuple[float, float, float]
    sky_horizon: tuple[float, float, float]
    sea_deep: tuple[float, float, float]
    lowland: tuple[float, float, float]
    midland: tuple[float, float, float]
    highland: tuple[float, float, float]
    peak: tuple[float, float, float]
    grass_density: float
    cloud_cover: float
    aurora: float = 0.0


BIOMES: dict[str, BiomePalette] = {
    "beach": BiomePalette(
        "beach", "Tropical Coral Atoll",
        (0.08, 0.42, 0.82), (0.62, 0.88, 0.98), (0.02, 0.36, 0.52),
        (0.93, 0.87, 0.68), (0.24, 0.62, 0.26), (0.36, 0.42, 0.34), (0.88, 0.90, 0.92),
        grass_density=0.85, cloud_cover=0.42,
    ),
    "desert": BiomePalette(
        "desert", "Red-Rock Badlands",
        (0.18, 0.36, 0.68), (0.94, 0.72, 0.48), (0.06, 0.24, 0.34),
        (0.86, 0.64, 0.38), (0.76, 0.38, 0.20), (0.54, 0.24, 0.14), (0.92, 0.82, 0.68),
        grass_density=0.18, cloud_cover=0.18,
    ),
    "jungle": BiomePalette(
        "jungle", "Emerald Rainforest",
        (0.07, 0.30, 0.52), (0.56, 0.78, 0.74), (0.02, 0.26, 0.30),
        (0.46, 0.42, 0.26), (0.10, 0.46, 0.16), (0.16, 0.34, 0.18), (0.64, 0.70, 0.66),
        grass_density=1.00, cloud_cover=0.68,
    ),
    "volcanic": BiomePalette(
        "volcanic", "Obsidian Caldera",
        (0.06, 0.05, 0.08), (0.48, 0.18, 0.10), (0.04, 0.08, 0.12),
        (0.16, 0.14, 0.15), (0.22, 0.20, 0.22), (0.34, 0.26, 0.24), (0.92, 0.34, 0.10),
        grass_density=0.12, cloud_cover=0.58,
    ),
    "arctic": BiomePalette(
        "arctic", "Glacial Fjord",
        (0.04, 0.12, 0.28), (0.52, 0.72, 0.88), (0.02, 0.16, 0.28),
        (0.68, 0.76, 0.82), (0.80, 0.88, 0.94), (0.52, 0.58, 0.66), (0.96, 0.98, 1.00),
        grass_density=0.22, cloud_cover=0.35, aurora=0.85,
    ),
    "martian": BiomePalette(
        "martian", "Ochre Rift",
        (0.24, 0.12, 0.10), (0.84, 0.48, 0.30), (0.18, 0.10, 0.08),
        (0.68, 0.34, 0.18), (0.56, 0.24, 0.14), (0.40, 0.18, 0.12), (0.88, 0.66, 0.52),
        grass_density=0.05, cloud_cover=0.22,
    ),
}


class SelCompileError(ValueError):
    """A program that parses and cannot be lowered. Says the line and column."""

    def __init__(self, msg: str, pos: tuple[int, int] | None = None, source: str = "") -> None:
        self.msg = msg
        self.line, self.col = pos or (None, None)
        lines = source.split("\n")
        super().__init__(format_error(msg, *pos, lines[pos[0] - 1] if pos[0] <= len(lines) else "") if pos else msg)


class _Refused(Exception):
    """Why an expression cannot be lowered, before it is known where that is."""


# As viewer/compiler.mjs: the two compilers take the same programs.
_BUILTINS = {"sin": math.sin, "cos": math.cos, "exp": math.exp, "sqrt": math.sqrt}
_OPERATORS = frozenset({"+", "-", "*", "/", "^", "**"})
_F32_MAX = 3.4028234e38
_F32_TINY = 1.1754944e-38
_MAX_WHOLE_POWER = 1024
_MAX_OPERATIONS = 200_000      # of one gradient written out in full
_NOT_LOWERED = {
    "Str": "a string", "Param": "a decision variable '?'", "Tup": "a tuple", "Vec": "a tensor literal", "Norm": "a norm '|| ||'",
    "Not": "'not'", "Index": "indexing '[ ]'", "Deriv": "the postfix derivative f' (write '[u] f)", "Lambda": "a lambda", "All": "':'",
}
_BINDER_SYMBOL = {"sum": "+[ ]", "prod": "*[ ]", "int": "int[ ]", "min": "min[ ]", "max": "max[ ]", "soft": "softmin[ ]", "all": "all[ ]", "any": "any[ ]", "E": "E[ ]", "lse": "lse[ ]"}


def _finite(v: float) -> float:
    if not math.isfinite(v) or abs(v) > _F32_MAX:
        raise _Refused("this constant is not a finite 32-bit number")
    return v


def _num(v: float) -> N.Num:
    return N.Num(repr(float(v)))


def _is_zero(e: object) -> bool:
    return isinstance(e, N.Num) and float(e.text) == 0.0


def _is_one(e: object) -> bool:
    return isinstance(e, N.Num) and float(e.text) == 1.0


def _add(a: object, b: object) -> object:
    if _is_zero(a):
        return b
    if _is_zero(b):
        return a
    return N.BinOp("+", a, b)


def _sub(a: object, b: object) -> object:
    if _is_zero(b):
        return a
    if _is_zero(a):
        return N.Neg(b)
    return N.BinOp("-", a, b)


def _mul(a: object, b: object) -> object:
    if _is_zero(a) or _is_zero(b):
        return _num(0.0)
    if _is_one(a):
        return b
    if _is_one(b):
        return a
    return N.BinOp("*", a, b)


def _subst(e: object, mapping: dict[str, object]) -> object:
    """Replace the free names of a lowered expression, all at once."""
    if isinstance(e, N.Name):
        return mapping.get(e.id, e)
    if isinstance(e, N.Neg):
        return N.Neg(_subst(e.expr, mapping))
    if isinstance(e, N.BinOp):
        return N.BinOp(e.op, _subst(e.left, mapping), _subst(e.right, mapping))
    if isinstance(e, N.Call):
        return N.Call(e.fn, tuple(_subst(a, mapping) for a in e.args))
    return e


def _size(e: object) -> int:
    n, todo = 0, [e]
    while todo:
        e = todo.pop()
        n += 1
        todo += (e.expr,) if isinstance(e, N.Neg) else (e.left, e.right) if isinstance(e, N.BinOp) else e.args if isinstance(e, N.Call) else ()
    return n


def _copy_positions(to: object, like: object) -> None:
    """Give a tree without source positions those of an equal tree that has them."""
    if isinstance(to, tuple) and isinstance(like, tuple):
        for a, b in zip(to, like):
            _copy_positions(a, b)
    elif is_dataclass(to) and type(to).__name__ == type(like).__name__:
        if hasattr(like, "pos"):
            object.__setattr__(to, "pos", like.pos)
        for f in fields(to):
            _copy_positions(getattr(to, f.name), getattr(like, f.name, None))


class _Lowering:
    """Reduces every definition to closed form over its own parameters, in whatever order they are written.

    Constants and gradient binders are resolved in the scope of the definition they are written in, so inlining a call
    can neither capture a constant nor rebind a gradient variable. A parameter hides a constant of the same name.
    What is left is numbers, parameters, `+ - * / ^`, the built-in functions, and calls of other definitions.
    """

    def __init__(self, stmts: list, source: str) -> None:
        self.source = source
        self.defs: dict[str, N.Def] = {}
        self.consts: dict[str, float] = {}
        self.fns: dict[str, N.Def] = {}
        self.active: set[str] = set()
        self.values: dict[tuple, tuple[object, float | None]] = {}
        self.operations = 0
        for st in stmts:
            if not isinstance(st, N.Def) or st.index is not None:
                self.fail("only definitions are lowered: name = number, or name(u, v) = expression", st)
            if st.where:
                self.fail("'where' is not lowered; give the helper its own definition", st.where[0], st)
            if st.name in self.defs:
                first = getattr(self.defs[st.name], "pos", None)
                self.fail(f"'{st.name}' is defined twice{f' (first on line {first[0]})' if first else ''}", st)
            if st.name in _BUILTINS:
                self.fail(f"'{st.name}' is a built-in function", st)
            for i, p in enumerate(st.params or ()):
                if p in st.params[:i]:
                    self.fail(f"the parameter '{p}' is listed twice", st)
            self.defs[st.name] = st
        for st in self.defs.values():
            try:
                self.resolve(st)
            except RecursionError:
                self.fail("this is nested too deeply to compile", st)

    def fail(self, msg: str, *at: object) -> NoReturn:
        raise SelCompileError(msg, next((e.pos for e in at if hasattr(e, "pos")), None), self.source)

    def resolve(self, st: N.Def) -> None:
        if st.name in self.consts or st.name in self.fns:
            return
        if st.name in self.active:
            self.fail(f"'{st.name}' is defined in terms of itself", st)
        self.active.add(st.name)
        body = self.lower(st.body, frozenset(st.params or ()))
        if st.params is None:
            self.consts[st.name] = self.value(body)
        else:
            self.fns[st.name] = replace(st, body=body)
        self.active.discard(st.name)

    def lower(self, e: object, scope: frozenset[str]) -> object:
        try:
            out = self._lower(e, scope)
            if hasattr(e, "pos") and not hasattr(out, "pos"):
                object.__setattr__(out, "pos", e.pos)
            self.value(out)         # refuses a division by zero, and a constant no target can hold
            return out
        except _Refused as why:
            self.fail(str(why), e)

    def _lower(self, e: object, scope: frozenset[str]) -> object:
        if isinstance(e, N.Num):
            return e
        if isinstance(e, N.Name):
            if e.id in scope:
                return e
            st = self.defs.get(e.id)
            if st is None:
                raise _Refused(f"'{e.id}' needs an argument: {e.id}(x)" if e.id in _BUILTINS else f"'{e.id}' is not defined")
            if st.params is not None:
                raise _Refused(f"'{e.id}' is a function; call it with its arguments: {e.id}({', '.join(st.params)})")
            self.resolve(st)
            return _num(self.consts[e.id])
        if isinstance(e, N.Neg):
            return N.Neg(self.lower(e.expr, scope))
        if isinstance(e, N.BinOp):
            if e.op not in _OPERATORS:
                raise _Refused(f"cannot lower the operator '{e.op}'")
            left, right = self.lower(e.left, scope), self.lower(e.right, scope)
            if e.op in ("^", "**"):
                k = self.value(right)
                if k is not None:
                    if k == int(k) and abs(k) > _MAX_WHOLE_POWER:
                        raise _Refused(f"the exponent {k:g} is beyond {_MAX_WHOLE_POWER}")
                    right = _num(k)
                return N.BinOp("^", left, right)
            return N.BinOp(e.op, left, right)
        if isinstance(e, N.Call):
            if not isinstance(e.fn, N.Name):
                raise _Refused("only a named function can be called")
            name, st = e.fn.id, self.defs.get(e.fn.id)
            if st is None and name not in _BUILTINS:
                raise _Refused(f"the function '{name}' is not defined; the built-in ones are sin, cos, exp and sqrt")
            if st is not None and st.params is None:
                raise _Refused(f"'{name}' is a number, not a function")
            arity = 1 if st is None else len(st.params)
            if len(e.args) != arity:
                raise _Refused(f"'{name}' takes {arity} argument{'' if arity == 1 else 's'}, not {len(e.args)}")
            if st is not None:
                self.resolve(st)
            return N.Call(e.fn, tuple(self.lower(a, scope) for a in e.args))
        if isinstance(e, N.Binder):
            if e.kind != "grad":
                raise _Refused(f"cannot lower the binder {_BINDER_SYMBOL.get(e.kind, e.kind)}; only the gradient '[u] is")
            if len(e.binds) != 1 or not isinstance(e.binds[0], N.BindVar):
                raise _Refused("differentiate by one variable at a time: '[u] f")
            var = e.binds[0].name
            if var not in scope:
                raise _Refused(f"cannot differentiate by '{var}': it is not a parameter of this function")
            body = self.lower(e.body, scope)
            self.operations = 0
            return self.diff(body, var, e)
        if isinstance(e, N.App):
            raise _Refused("this reads as a function applied to a negative; put a space after '-' to subtract" if isinstance(e.arg, N.Neg)
                           else "two values side by side are not lowered; write a * b to multiply, or f(x) to call")
        raise _Refused(f"cannot lower {_NOT_LOWERED.get(type(e).__name__, type(e).__name__)}")

    def inline(self, e: N.Call) -> object:
        fd = self.fns[e.fn.id]
        self.operations += _size(fd.body)
        if self.operations > _MAX_OPERATIONS:
            raise _Refused(f"this gradient expands to more than {_MAX_OPERATIONS} operations; simplify it")
        return _subst(fd.body, dict(zip(fd.params, e.args)))

    def value(self, e: object, given: tuple[tuple[str, float], ...] = ()) -> float | None:
        """The number a lowered expression always is, or None when it depends on a parameter that is not given."""
        key = id(e), given
        if key not in self.values:
            self.values[key] = (e, self._value(e, given))        # holding e keeps its id its own
        return self.values[key][1]

    def _value(self, e: object, given: tuple[tuple[str, float], ...]) -> float | None:
        if isinstance(e, N.Num):
            return _finite(float(e.text))
        if isinstance(e, N.Name):
            return dict(given).get(e.id)
        if isinstance(e, N.Neg):
            x = self.value(e.expr, given)
            return None if x is None else -x
        if isinstance(e, N.Call):
            args = [self.value(a, given) for a in e.args]
            if e.fn.id in self.fns:
                fd = self.fns[e.fn.id]
                return self.value(fd.body, tuple((p, x) for p, x in zip(fd.params, args) if x is not None))
            if args[0] is None:
                return None
            try:
                return _finite(_BUILTINS[e.fn.id](args[0]))
            except (OverflowError, ValueError):
                return _finite(math.inf)
        x, y = self.value(e.left, given), self.value(e.right, given)
        if e.op == "/" and y == 0.0 or e.op == "^" and x == 0.0 and y is not None and y < 0.0:
            raise _Refused("division by zero")
        if e.op == "^" and y == 0.0:
            return 1.0
        if e.op == "*" and 0.0 in (x, y) or e.op == "/" and x == 0.0 or e.op == "-" and e.left == e.right:
            return 0.0
        if x is None or y is None:
            return None
        if e.op == "^":
            try:
                p = x ** y
            except OverflowError:
                p = math.inf
            return _finite(math.nan if isinstance(p, complex) else p)
        return _finite({"+": x + y, "-": x - y, "*": x * y}[e.op] if e.op != "/" else x / y)

    def diff(self, e: object, var: str, at: object) -> object:
        """The exact partial derivative of a lowered expression. `at` is where it was asked for."""
        if isinstance(e, N.Num):
            return _num(0.0)
        if isinstance(e, N.Name):
            return _num(1.0 if e.id == var else 0.0)
        if isinstance(e, N.Neg):
            d = self.diff(e.expr, var, at)
            return _num(0.0) if _is_zero(d) else N.Neg(d)
        if isinstance(e, N.Call):
            if e.fn.id in self.fns:
                return self.diff(self.inline(e), var, at)
            u = e.args[0]
            du = self.diff(u, var, at)
            if _is_zero(du):
                return du
            if e.fn.id == "sin":
                return _mul(N.Call(N.Name("cos"), (u,)), du)
            if e.fn.id == "cos":
                return N.Neg(_mul(N.Call(N.Name("sin"), (u,)), du))
            if e.fn.id == "exp":
                return _mul(e, du)
            return N.BinOp("/", du, _mul(_num(2.0), e))         # sqrt
        dl, dr = self.diff(e.left, var, at), self.diff(e.right, var, at)
        if e.op == "+":
            return _add(dl, dr)
        if e.op == "-":
            return _sub(dl, dr)
        if e.op == "*":
            return _add(_mul(dl, e.right), _mul(e.left, dr))
        if e.op == "/":
            if _is_zero(dr):
                return N.BinOp("/", dl, e.right)
            return N.BinOp("/", _sub(_mul(dl, e.right), _mul(e.left, dr)), N.BinOp("^", e.right, _num(2.0)))
        k = self.value(e.right)
        if k is None:
            if _is_zero(dl) and _is_zero(dr):
                return dl
            self.fail("cannot differentiate a power whose exponent is not a constant", e, at)
        if _is_zero(dl) or k == 0.0:
            return _num(0.0)
        return _mul(_mul(_num(k), e.left if k == 2.0 else N.BinOp("^", e.left, _num(k - 1.0))), dl)


def _mangle(name: str) -> str:
    return re.sub("_(?=_)", "_x5f", name)       # GLSL and WGSL reserve a double underscore


def _fmt_f(txt: str, target: str) -> str:
    """A number with all the precision the target holds: 64-bit in NumPy and JavaScript, 32-bit elsewhere."""
    val = float(txt)
    s = repr(val) if target in ("numpy", "js") else "0.0" if abs(val) < _F32_TINY else f"{val:.9g}"
    if "." not in s and "e" not in s:
        s += ".0"
    return f"({s})" if s.startswith("-") else s


def _lower_expr(e: object, target: str, fn_names: set[str], powers: dict[int, str]) -> str:
    """Source text of a lowered expression. Whole powers from the 4th up are calls, named in `powers`."""
    if isinstance(e, N.Num):
        return _fmt_f(e.text, target)
    if isinstance(e, N.Name):
        return f"p_{_mangle(e.id)}"         # a parameter may be called what a target reserves
    if isinstance(e, N.Neg):
        return f"(-{_lower_expr(e.expr, target, fn_names, powers)})"
    prefix = {"numpy": "np.", "js": "Math."}.get(target, "")
    if isinstance(e, N.BinOp):
        lhs = _lower_expr(e.left, target, fn_names, powers)
        if e.op == "^":
            if not isinstance(e.right, N.Num) or float(e.right.text) % 1.0:
                return f"{prefix}{'power' if target == 'numpy' else 'pow'}({lhs}, {_lower_expr(e.right, target, fn_names, powers)})"
            # products: a GPU's pow() refuses a negative base
            k = int(float(e.right.text))
            n = abs(k)
            out = "1.0" if n == 0 else f"({' * '.join([f'({lhs})'] * n)})" if n <= 3 else f"{powers[n]}({lhs})"
            return f"(1.0 / {out})" if k < 0 else out
        return f"({lhs} {e.op} {_lower_expr(e.right, target, fn_names, powers)})"
    args = ", ".join(_lower_expr(a, target, fn_names, powers) for a in e.args)
    return f"sel_{_mangle(e.fn.id)}({args})" if e.fn.id in fn_names else f"{prefix}{e.fn.id}({args})"


def _whole_powers(e: object) -> set[int]:
    """The whole powers from the 4th up in an expression, and those their products are made of."""
    if isinstance(e, N.Neg):
        return _whole_powers(e.expr)
    if isinstance(e, N.Call):
        return set().union(*map(_whole_powers, e.args))
    if not isinstance(e, N.BinOp):
        return set()
    found = _whole_powers(e.left) | _whole_powers(e.right)
    if e.op == "^" and isinstance(e.right, N.Num) and float(e.right.text) % 1.0 == 0.0:
        n = abs(int(float(e.right.text)))
        while n > 3:
            found.add(n)
            n //= 2
    return found


_CPP_HEAD = """// Auto-compiled from sel/world_fabric.sel (100% MIT)
#ifdef __METAL_VERSION__
#include <metal_stdlib>
using namespace metal;
#else
#include <cmath>
using std::cos;
using std::exp;
using std::pow;
using std::sin;
using std::sqrt;
#endif"""


class CompiledSelFabric:
    """Compiled multi-target procedural fabric directly lowered from `.sel` source."""

    def __init__(self, sel_path: Path = WORLD_FABRIC_SEL_PATH) -> None:
        self.sel_path = sel_path
        self.sel_source = sel_path.read_text(encoding="utf-8")
        try:
            self._compile()
        except (RecursionError, MemoryError, SyntaxError) as too_deep:     # Python's own compiler gives up in any of these ways
            raise SelCompileError("the source is nested too deeply to compile", (1, 1), self.sel_source) from too_deep

    def _compile(self) -> None:
        stmts = sel.parse(self.sel_source)
        if sel is not _bundled and not all(hasattr(st, "pos") for st in stmts):
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                _copy_positions(tuple(stmts), tuple(_bundled.parse(self.sel_source)))
        lowered = _Lowering(stmts, self.sel_source)
        self.consts: dict[str, float] = {n: lowered.consts[n] for n in lowered.defs if n in lowered.consts}
        self.expanded_fns: dict[str, tuple[list[str], object]] = {
            n: (list(lowered.fns[n].params), lowered.fns[n].body) for n in lowered.defs if n in lowered.fns
        }
        prefix = "sel_ipow"
        while any(f"sel_{_mangle(n)}".startswith(prefix) for n in self.expanded_fns):
            prefix += "w"
        self._powers = {n: f"{prefix}{n}" for n in sorted(set().union(*(_whole_powers(body) for _, body in self.expanded_fns.values())))}
        self._numpy_env: dict[str, Callable[..., np.ndarray | float]] = {}
        self._compile_numpy_runtime()

    def _functions(self, target: str) -> Iterator[tuple[str, list[str], str]]:
        """Name, parameters and body of every function a target needs, each after the ones it calls."""
        for n, name in self._powers.items():         # x^n is (x*x)^(n/2), times x when n is odd
            half = _lower_expr(N.BinOp("^", N.Name("x"), N.Num(str(n // 2))), target, set(), self._powers).replace("p_x", "p_x * p_x")
            yield name, ["p_x"], f"(p_x * {half})" if n % 2 else half
        fn_names, done = set(self.expanded_fns), set()

        def calls(e: object) -> Iterator[str]:
            if isinstance(e, N.Neg):
                yield from calls(e.expr)
            elif isinstance(e, N.BinOp):
                yield from calls(e.left)
                yield from calls(e.right)
            elif isinstance(e, N.Call):
                if e.fn.id in fn_names:
                    yield e.fn.id
                for a in e.args:
                    yield from calls(a)

        def visit(name: str) -> Iterator[tuple[str, list[str], str]]:
            if name in done:
                return
            done.add(name)
            params, body = self.expanded_fns[name]
            for callee in calls(body):
                yield from visit(callee)
            yield f"sel_{_mangle(name)}", [f"p_{_mangle(p)}" for p in params], _lower_expr(body, target, fn_names, self._powers)

        for name in self.expanded_fns:
            yield from visit(name)

    def _compile_numpy_runtime(self) -> None:
        ns: dict[str, object] = {"np": np}
        exec("\n\n".join(f"def {name}({', '.join(params)}):\n    return {expr}" for name, params, expr in self._functions("numpy")), ns)
        for name in self.expanded_fns:
            self._numpy_env[name] = ns[f"sel_{_mangle(name)}"]  # type: ignore[assignment]

    def call(self, fn_name: str, *args: np.ndarray | float) -> np.ndarray | float:
        return self._numpy_env[fn_name](*args)

    def emit_targets(self) -> dict[str, str]:
        cpp_metal, glsl, wgsl, js = (
            [_CPP_HEAD],
            ["#version 300 es\nprecision highp float;\n// Auto-compiled from sel/world_fabric.sel"],
            ["// Auto-compiled from sel/world_fabric.sel"],
            ["// Auto-compiled from sel/world_fabric.sel (ESM)"],
        )
        for name, params, expr in self._functions("c"):
            c_params = ", ".join(f"float {p}" for p in params)
            cpp_metal.append(f"inline float {name}({c_params}) {{\n  return {expr};\n}}")
            glsl.append(f"float {name}({c_params}) {{\n  return {expr};\n}}")
            wgsl.append(f"fn {name}({', '.join(f'{p}: f32' for p in params)}) -> f32 {{\n  return {expr};\n}}")
        for name, params, expr in self._functions("js"):
            js.append(f"export function {name}({', '.join(params)}) {{\n  return {expr};\n}}")
        return {
            "cpp_metal": "\n\n".join(cpp_metal) + "\n",
            "webgl2_glsl": "\n\n".join(glsl) + "\n",
            "webgpu_wgsl": "\n\n".join(wgsl) + "\n",
            "javascript_esm": "\n\n".join(js) + "\n",
        }


DEFAULT_FABRIC = CompiledSelFabric()


def synthesize_tileable_textures(
    biome_key: str = "jungle",
    size: int = 256,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Evaluate `.sel` `fbm_weave`, `bump_du`, and `bump_dv` into tileable albedo, bump, and analytical normal maps."""
    pal = BIOMES[biome_key]
    u = np.linspace(0.0, 2.0 * math.pi, size, endpoint=False)
    uu, vv = np.meshgrid(u, u, indexing="xy")
    phase = float(seed % 997) * 0.173
    fbm = np.asarray(DEFAULT_FABRIC.call("fbm_weave", uu, vv, phase), dtype=np.float32)
    du = np.asarray(DEFAULT_FABRIC.call("bump_du", uu, vv, phase), dtype=np.float32)
    dv = np.asarray(DEFAULT_FABRIC.call("bump_dv", uu, vv, phase), dtype=np.float32)
    bump = ((fbm - fbm.min()) / max(float(fbm.max() - fbm.min()), 1e-6)).astype(np.float32)
    nx, ny, nz = -du, dv, np.ones_like(du)       # OpenGL: green is up the image, and v runs down it
    inv_len = 1.0 / np.maximum(np.sqrt(nx * nx + ny * ny + nz * nz), 1e-6)
    normals = np.stack([nx * inv_len, ny * inv_len, nz * inv_len], axis=-1).astype(np.float32)
    channels = [
        np.asarray(DEFAULT_FABRIC.call("strata_channel", bump, pal.lowland[c], pal.midland[c], pal.highland[c]), dtype=np.float32)
        for c in range(3)
    ]
    rgb = np.stack(channels, axis=-1)
    albedo = np.clip(rgb * 255.0, 0.0, 255.0).astype(np.uint8)
    return albedo, bump, normals


def synthesize_equirect_skybox(
    biome_key: str = "jungle",
    width: int = 512,
    height: int = 256,
    seed: int = 42,
) -> np.ndarray:
    """Evaluate `.sel` `sky_cloud_field` and `sky_aurora_ribbon` into an equirectangular skybox."""
    pal = BIOMES[biome_key]
    theta = np.linspace(0.0, 2.0 * math.pi, width, endpoint=False)[None, :]
    phi = np.linspace(0.5 * math.pi, -0.5 * math.pi, height)[:, None]
    elev = np.clip(np.sin(phi), 0.0, 1.0)
    sky = np.stack(
        [
            np.asarray(DEFAULT_FABRIC.call("sky_rayleigh_channel", elev, pal.sky_zenith[c], pal.sky_horizon[c]), dtype=np.float32)
            for c in range(3)
        ],
        axis=-1,
    )
    clouds = np.asarray(DEFAULT_FABRIC.call("sky_cloud_field", theta, phi, float(seed)), dtype=np.float32)
    cloud_mask = np.clip((clouds - (1.0 - pal.cloud_cover)) * 2.4, 0.0, 1.0) * (elev > 0.04)
    sky = sky * (1.0 - 0.55 * cloud_mask[..., None]) + np.array([0.96, 0.97, 0.99], np.float32) * (0.55 * cloud_mask[..., None])
    if pal.aurora > 0.0:
        ribbon = np.asarray(DEFAULT_FABRIC.call("sky_aurora_ribbon", theta, phi), dtype=np.float32)
        sky += pal.aurora * ribbon[..., None] * np.array([0.10, 0.72, 0.48], np.float32)
    return np.clip(sky * 255.0, 0.0, 255.0).astype(np.uint8)


# Building surfaces (`world_fabric.sel` section 9): what each is called in the .sel, its
# colours from dark to light, its size in metres for one 2*pi tile, and its roughness from dark to light.
@dataclass(frozen=True)
class BuildingSurface:
    key: str
    label: str
    dark: tuple[float, float, float]
    light: tuple[float, float, float]
    tile_m: float
    rust: tuple[float, float, float] | None = None
    rough: tuple[float, float] = (0.9, 0.9)


BUILDING_SURFACES: dict[str, BuildingSurface] = {
    "concrete": BuildingSurface("concrete", "Board-formed cast concrete", (0.46, 0.45, 0.43), (0.80, 0.79, 0.76), 4.0, rough=(0.92, 0.78)),
    "block": BuildingSurface("block", "Concrete block", (0.44, 0.44, 0.42), (0.78, 0.77, 0.74), 3.2, rough=(0.95, 0.85)),
    "corrugated": BuildingSurface("corrugated", "Corrugated galvanised steel", (0.50, 0.53, 0.55), (0.68, 0.70, 0.71), 6.0,
                                  rust=(0.45, 0.22, 0.10), rough=(0.42, 0.30)),
    "plate": BuildingSurface("plate", "Riveted steel plate", (0.22, 0.25, 0.28), (0.52, 0.56, 0.60), 8.0, rough=(0.55, 0.34)),
    # 6 bays of 2 m, 4 floors of 3.5 m
    "glass": BuildingSurface("glass", "Glass curtain wall", (0.07, 0.13, 0.19), (0.74, 0.77, 0.80), 13.0, rough=(0.04, 0.35)),
}


RUST_ROUGHNESS = 0.9


def _tone_and_rust(surf: BuildingSurface, uu: np.ndarray, vv: np.ndarray, phase: float) -> tuple[np.ndarray, np.ndarray | float]:
    """How far each texel is from the dark end of a surface to the light one, and how much of it is rust."""
    if surf.rust is None:
        return np.clip(np.asarray(DEFAULT_FABRIC.call(f"{surf.key}_tone", uu, vv, phase)), 0.0, 1.0), 0.0
    rust = np.clip((np.asarray(DEFAULT_FABRIC.call("corrugated_rust", uu, vv, phase)) - 0.25) * 1.8, 0.0, 1.0)
    return 0.5 + 0.5 * np.asarray(DEFAULT_FABRIC.call("concrete_mottle", uu, vv, phase)), rust


def synthesize_building_roughness(key: str = "concrete", size: int = 256, seed: int = 42) -> np.ndarray:
    """The roughness map (float32, 0..1) that goes with `synthesize_building_surface` of the same key, size and seed."""
    surf = BUILDING_SURFACES[key]
    u = np.linspace(0.0, 2.0 * math.pi, size, endpoint=False)
    tone, rust = _tone_and_rust(surf, *np.meshgrid(u, u, indexing="xy"), float(seed % 997) * 0.173)
    dark, light = surf.rough
    return np.clip((1.0 - rust) * (dark + (light - dark) * tone) + rust * RUST_ROUGHNESS, 0.0, 1.0).astype(np.float32)


def synthesize_building_surface(
    key: str = "concrete",
    size: int = 256,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Evaluate a `.sel` building surface into a tileable albedo (uint8), height and analytical normal map.

    The normals come from the surface's own `'[u]` / `'[v]` derivatives in `world_fabric.sel`, in the OpenGL
    convention: green is brighter where the surface faces the top of the image.
    Corrugated steel takes its colour from `corrugated_rust`; the others from their `_tone`.
    """
    surf = BUILDING_SURFACES[key]
    u = np.linspace(0.0, 2.0 * math.pi, size, endpoint=False)
    uu, vv = np.meshgrid(u, u, indexing="xy")
    phase = float(seed % 997) * 0.173
    height = np.asarray(DEFAULT_FABRIC.call(f"{key}_height", uu, vv, phase), dtype=np.float64)
    du = np.asarray(DEFAULT_FABRIC.call(f"{key}_du", uu, vv, phase), dtype=np.float64)
    dv = np.asarray(DEFAULT_FABRIC.call(f"{key}_dv", uu, vv, phase), dtype=np.float64)
    # d/du of the height per tile, scaled to a slope per pixel-ish so the bump reads at any size
    k = 1.0 / 16.0
    nx, ny, nz = -du * k, dv * k, np.ones_like(du)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    normals = np.stack([nx * inv_len, ny * inv_len, nz * inv_len], axis=-1).astype(np.float32)
    dark, light = np.array(surf.dark), np.array(surf.light)
    tone, rust = _tone_and_rust(surf, uu, vv, phase)
    rgb = dark + (light - dark) * tone[..., None]
    if surf.rust is not None:
        rust = np.asarray(rust)[..., None]
        rgb = (1.0 - rust) * rgb + rust * np.array(surf.rust)
    albedo = np.clip(rgb * 255.0, 0.0, 255.0).astype(np.uint8)
    return albedo, height.astype(np.float32), normals
