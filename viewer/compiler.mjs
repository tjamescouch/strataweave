// Symbolic differentiation and code generation for .sel fabrics, following src/strataweave/__init__.py.
//
// Expressions live in one hash-consed graph: equal subexpressions are one node, so a height and its derivatives share
// their work, two formulas are the same when their ids are, and emitted code names each shared value once.
import { parse, posOf, SelError } from "./sel.mjs";

export { SelError };
const FUNCS = { sin: Math.sin, cos: Math.cos, exp: Math.exp, sqrt: Math.sqrt };
const F32_MAX = 3.4028234e38, MAX_NODES = 60000, MAX_INT_POWER = 1024;
const isPow = (op) => op === "^" || op === "**";

export class Graph {
  constructor() { this.nodes = []; this.ids = new Map(); this.at = null; }

  add(op, a = -1, b = -1, val = null) {
    const key = `${op},${a},${b},${val}`;
    let id = this.ids.get(key);
    if (id === undefined) {
      id = this.nodes.length;
      if (id >= MAX_NODES) throw this.error(`this expands to more than ${MAX_NODES} operations; simplify it`);
      this.nodes.push({ op, a, b, val, at: this.at });
      this.ids.set(key, id);
    }
    return id;
  }
  error(msg, at = this.at) { return new SelError(msg, at?.line ?? 1, at?.col ?? 1, at?.length ?? 1); }
  num(v) {
    if (!Number.isFinite(v) || Math.abs(v) > F32_MAX) throw this.error("this constant is not a finite 32-bit number");
    return this.add("num", -1, -1, v === 0 ? 0 : v);
  }
  name(n) { return this.add("var", -1, -1, n); }
  value(id) { const n = this.nodes[id]; return n.op === "num" ? n.val : null; }

  plus(a, b) {
    const x = this.value(a), y = this.value(b);
    if (x !== null && y !== null) return this.num(x + y);
    if (x === 0) return b;
    if (y === 0) return a;
    if (a === b) return this.times(this.num(2), a);
    return a < b ? this.add("+", a, b) : this.add("+", b, a);
  }
  minus(a, b) {
    const x = this.value(a), y = this.value(b);
    if (x !== null && y !== null) return this.num(x - y);
    if (y === 0) return a;
    if (x === 0) return this.neg(b);
    return a === b ? this.num(0) : this.add("-", a, b);
  }
  times(a, b) {
    const x = this.value(a), y = this.value(b);
    if (x !== null && y !== null) return this.num(x * y);
    if (x === 0 || y === 0) return this.num(0);
    if (x === 1) return b;
    if (y === 1) return a;
    return a < b ? this.add("*", a, b) : this.add("*", b, a);
  }
  over(a, b) {
    const x = this.value(a), y = this.value(b);
    if (y === 0) throw this.error("division by zero");
    if (x !== null && y !== null) return this.num(x / y);
    if (x === 0) return a;
    return y === 1 ? a : this.add("/", a, b);
  }
  neg(a) {
    const n = this.nodes[a];
    return n.op === "num" ? this.num(-n.val) : n.op === "neg" ? n.a : this.add("neg", a);
  }
  call(fn, a) {
    const x = this.value(a);
    return x === null ? this.add(fn, a) : this.num(FUNCS[fn](x));
  }
  // Whole powers become products, so a negative base is as good on a GPU, whose pow() refuses it, as anywhere.
  pow(a, k) {
    if (Number.isInteger(k)) {
      if (Math.abs(k) > MAX_INT_POWER) throw this.error(`the exponent ${k} is beyond ${MAX_INT_POWER}`);
      let out = this.num(1), sq = a;
      for (let n = Math.abs(k); n; n >>= 1) {
        if (n & 1) out = this.times(out, sq);
        if (n > 1) sq = this.times(sq, sq);
      }
      return k < 0 ? this.over(this.num(1), out) : out;
    }
    const x = this.value(a);
    return x === null ? this.add("pow", a, this.num(k)) : this.num(x ** k);
  }
  make(op, a, b) {
    switch (op) {
      case "+": return this.plus(a, b);
      case "-": return this.minus(a, b);
      case "*": return this.times(a, b);
      case "/": return this.over(a, b);
      case "neg": return this.neg(a);
      case "pow": { const k = this.value(b); return k === null ? this.add("pow", a, b) : this.pow(a, k); }
      default: return this.call(op, a);
    }
  }

  /** Replace variables by nodes, all at once: map is name -> id. */
  subst(id, map, memo = new Map()) {
    if (memo.has(id)) return memo.get(id);
    const { op, a, b, val } = this.nodes[id];
    const out = op === "num" ? id : op === "var" ? map.get(val) ?? id
      : this.make(op, this.subst(a, map, memo), b < 0 ? -1 : this.subst(b, map, memo));
    memo.set(id, out);
    return out;
  }

  /** The exact partial derivative of node id with respect to the variable called name. */
  diff(id, name, memo = new Map()) {
    if (memo.has(id)) return memo.get(id);
    const { op, a, b, val, at } = this.nodes[id], d = (k) => this.diff(k, name, memo);
    let out;
    if (op === "num") out = this.num(0);
    else if (op === "var") out = this.num(val === name ? 1 : 0);
    else if (op === "neg") out = this.neg(d(a));
    else if (op === "+") out = this.plus(d(a), d(b));
    else if (op === "-") out = this.minus(d(a), d(b));
    else if (op === "*") out = this.plus(this.times(d(a), b), this.times(a, d(b)));
    else if (op === "/") {
      const da = d(a), db = d(b);
      out = this.value(db) === 0 ? this.over(da, b) : this.over(this.minus(this.times(da, b), this.times(a, db)), this.times(b, b));
    } else if (op === "pow") {
      const k = this.value(b), da = d(a);
      if (k === null) {
        if (this.value(da) !== 0 || this.value(d(b)) !== 0) throw this.error("cannot differentiate a power whose exponent is not a constant", at);
        out = this.num(0);
      } else out = this.value(da) === 0 ? da : this.times(this.times(this.num(k), this.pow(a, k - 1)), da);
    } else {
      const da = d(a);
      if (this.value(da) === 0) out = da;
      else if (op === "sin") out = this.times(this.call("cos", a), da);
      else if (op === "cos") out = this.neg(this.times(this.call("sin", a), da));
      else if (op === "exp") out = this.times(id, da);
      else out = this.over(da, this.times(this.num(2), id));      // sqrt
    }
    memo.set(id, out);
    return out;
  }

  /** The nodes the roots need, each after its operands. */
  order(roots) {
    const seen = new Set(), out = [];
    const visit = (id) => {
      if (id < 0 || seen.has(id)) return;
      seen.add(id);
      visit(this.nodes[id].a);
      visit(this.nodes[id].b);
      out.push(id);
    };
    roots.forEach(visit);
    return out;
  }
  variables(roots) { return new Set(this.order(roots).map((id) => this.nodes[id]).filter((n) => n.op === "var").map((n) => n.val)); }

  /** Evaluate roots in float64 over n points. env: variable -> number or array of n numbers. */
  evaluate(roots, env, n = 1) {
    const at = new Map();
    for (const id of this.order(roots)) {
      const { op, a, b, val } = this.nodes[id], out = new Float64Array(n), x = at.get(a), y = at.get(b);
      if (op === "num") out.fill(val);
      else if (op === "var") {
        if (!(val in env)) throw new Error(`no value for ${val}`);
        if (typeof env[val] === "number") out.fill(env[val]); else out.set(env[val]);
      } else if (op === "+") for (let i = 0; i < n; i++) out[i] = x[i] + y[i];
      else if (op === "-") for (let i = 0; i < n; i++) out[i] = x[i] - y[i];
      else if (op === "*") for (let i = 0; i < n; i++) out[i] = x[i] * y[i];
      else if (op === "/") for (let i = 0; i < n; i++) out[i] = x[i] / y[i];
      else if (op === "neg") for (let i = 0; i < n; i++) out[i] = -x[i];
      else if (op === "pow") for (let i = 0; i < n; i++) out[i] = x[i] ** y[i];
      else { const f = FUNCS[op]; for (let i = 0; i < n; i++) out[i] = f(x[i]); }
      at.set(id, out);
    }
    return roots.map((r) => at.get(r));
  }

  /** The same for values past what a float64 holds: each root as [m, e], for m * 2^e. m is NaN where there is no value,
      such as the root of a negative number, and Infinity where even this cannot tell, such as exp(exp(x)) for a large x. */
  evaluateWide(roots, env, n = 1) {
    const at = new Map(), unknown = (m) => m === Infinity;
    for (const id of this.order(roots)) {
      const { op, a, b, val } = this.nodes[id], M = new Float64Array(n), E = new Float64Array(n), [xm, xe] = at.get(a) ?? [], [ym, ye] = at.get(b) ?? [];
      for (let i = 0; i < n; i++) {
        let m, e = 0;
        if (op === "num" || op === "var") m = op === "num" ? val : typeof env[val] === "number" ? env[val] : env[val][i];
        else {
          const p = xm[i], pe = xe[i], q = ym?.[i], qe = ye?.[i];
          if (Number.isNaN(p) || Number.isNaN(q)) m = NaN;
          else if (unknown(p) || unknown(q)) m = Infinity;
          else if (op === "+" || op === "-") {
            const r = op === "+" ? q : -q;
            [m, e] = p === 0 ? [r, qe] : r === 0 || pe >= qe ? [p + r * 2 ** (qe - pe), pe] : [r + p * 2 ** (pe - qe), qe];
          } else if (op === "*") [m, e] = [p * q, pe + qe];
          else if (op === "/") [m, e] = [q === 0 ? NaN : p / q, pe - qe];
          else if (op === "neg") [m, e] = [-p, pe];
          else if (op === "sqrt") [m, e] = pe % 2 ? [Math.sqrt(2 * p), (pe - 1) / 2] : [Math.sqrt(p), pe / 2];
          else if (op === "pow") {
            const k = q * 2 ** qe, bits = k * (pe + Math.log2(Math.abs(p)));
            if (p === 0 || k === 0) m = k === 0 ? 1 : k > 0 ? 0 : NaN;
            else if (p < 0 && !Number.isInteger(k)) m = NaN;
            else if (Math.abs(bits) > 1e9) m = Infinity;
            else [m, e] = [(p < 0 && k % 2 ? -1 : 1) * 2 ** (bits - Math.floor(bits)), Math.floor(bits)];
          } else {
            const x = p * 2 ** pe, bits = x / Math.LN2;
            if (!Number.isFinite(x) || (op === "exp" && Math.abs(x) > 1e9)) m = Infinity;
            else [m, e] = op === "exp" ? [2 ** (bits - Math.floor(bits)), Math.floor(bits)] : [FUNCS[op](x), 0];
          }
        }
        if (Number.isFinite(m) && m !== 0) { const k = Math.floor(Math.log2(Math.abs(m))); m /= 2 ** k; e += k; } else e = 0;
        M[i] = m;
        E[i] = e;
      }
      at.set(id, [M, E]);
    }
    return roots.map((r) => at.get(r));
  }
}

const LANG = {
  webgpu_wgsl: { let: (n, e) => `let ${n}: f32 = ${e};`, fn: (n) => n },
  webgl2_glsl: { let: (n, e) => `float ${n} = ${e};`, fn: (n) => n },
  javascript_esm: { let: (n, e) => `const ${n} = ${e};`, fn: (n) => `Math.${n}` },
};
const mangle = (n) => n.replace(/_(?=_)/g, "_x5f");      // GLSL and WGSL reserve a double underscore
export const paramName = (n) => "p_" + mangle(n);
export const fnName = (n) => "sel_" + mangle(n);

export function literal(v, target) {
  let s;
  if (target === "javascript_esm") s = String(v);
  else {
    s = Math.abs(v) < 1.1754944e-38 ? "0.0" : String(Number(v.toPrecision(9)));
    if (!/[.e]/.test(s)) s += ".0";
  }
  return s.startsWith("-") ? `(${s})` : s;
}

/** Straight-line code for roots: { lines, exprs }. names(variable) says how the target reads each variable. */
export function emitBody(graph, roots, target, names) {
  const L = LANG[target], order = graph.order(roots), uses = new Map(), text = new Map(), depth = new Map(), lines = [];
  for (const id of order) for (const k of [graph.nodes[id].a, graph.nodes[id].b]) if (k >= 0) uses.set(k, (uses.get(k) ?? 0) + 1);
  for (const id of order) {
    const { op, a, b, val } = graph.nodes[id], x = text.get(a), y = text.get(b);
    if (op === "num") text.set(id, literal(val, target));
    else if (op === "var") text.set(id, names(val));
    else {
      let e = op === "neg" ? `(-${x})` : op === "pow" ? `${L.fn("pow")}(${x}, ${y})` : op.length > 1 ? `${L.fn(op)}(${x})` : `(${x} ${op} ${y})`;
      let d = 1 + Math.max(depth.get(a) ?? 0, depth.get(b) ?? 0);
      if (uses.get(id) > 1 || d > 12) {         // shared, or nested deeper than shader compilers like
        const t = `t${lines.length}`;
        lines.push("  " + L.let(t, e));
        e = t;
        d = 0;
      }
      text.set(id, e);
      depth.set(id, d);
    }
  }
  return { lines, exprs: roots.map((r) => text.get(r)) };
}

/** One scalar function: fn sel_<name>(p_...: f32) -> f32, float sel_<name>(float p_...), or export function sel_<name>(p_...). */
export function emitFunction(graph, name, params, root, target) {
  const { lines, exprs } = emitBody(graph, [root], target, paramName), body = [...lines, `  return ${exprs[0]};`].join("\n"), n = fnName(name), ps = params.map(paramName);
  if (target === "webgpu_wgsl") return `fn ${n}(${ps.map((p) => `${p}: f32`).join(", ")}) -> f32 {\n${body}\n}`;
  if (target === "webgl2_glsl") return `float ${n}(${ps.map((p) => `float ${p}`).join(", ")}) {\n${body}\n}`;
  return `export function ${n}(${ps.join(", ")}) {\n${body}\n}`;
}

const NAMES = {
  Str: "a string", Param: "a decision variable '?'", Tup: "a tuple", Vec: "a tensor literal", Norm: "a norm '|| ||'", Not: "'not'", Index: "indexing '[ ]'",
  Deriv: "the postfix derivative f' (write '[u] f)", Lambda: "a lambda", All: "':'",
};
const SYMBOL = { sum: "+[ ]", prod: "*[ ]", int: "int[ ]", min: "min[ ]", max: "max[ ]", soft: "softmin[ ]", argmin: "argmin", argmax: "argmax", all: "all[ ]", any: "any[ ]", E: "E[ ]", lse: "lse[ ]" };

/** A compiled .sel program. fns: name -> { params, root, line, endLine }. errors and warnings are SelErrors. */
export class Fabric {
  constructor(src) {
    this.source = src;
    this.graph = new Graph();
    this.consts = new Map();
    this.fns = new Map();
    this.errors = [];
    this.warnings = [];
    this.defs = new Map();
    try { this.ast = parse(src, this.warnings); } catch (e) {
      if (!(e instanceof SelError)) throw e;
      this.errors.push(e);
      return;
    }
    for (const st of this.ast) {
      if (st.t !== "Def" || st.index) { this.fail("the studio reads only definitions: name = number, or name(u, v) = expression", st); continue; }
      if (st.where.length) { this.fail("'where' is not lowered; give the helper its own definition", st.where[0]); continue; }
      if (this.defs.has(st.name)) { this.fail(`'${st.name}' is defined twice (first on line ${posOf(this.defs.get(st.name)).line})`, st); continue; }
      if (Object.hasOwn(FUNCS, st.name)) { this.fail(`'${st.name}' is a built-in function`, st); continue; }
      const twice = st.params?.find((p, i) => st.params.indexOf(p) !== i);
      if (twice) { this.fail(`the parameter '${twice}' is listed twice`, st); continue; }
      this.defs.set(st.name, st);
    }
    this.state = new Map();
    for (const st of this.defs.values()) {
      try { this.resolve(st); } catch (e) {
        if (e instanceof RangeError) this.fail("this is nested too deeply to compile", st);
        else if (!(e instanceof SelError)) throw e;
        else if (!this.errors.some((o) => o.message === e.message && o.line === e.line && o.col === e.col)) this.errors.push(e);
      }
    }
    this.errors.sort((a, b) => a.line - b.line || a.col - b.col);
  }
  get ok() { return this.errors.length === 0; }
  fail(msg, node) { const p = posOf(node); this.errors.push(new SelError(msg, p.line, p.col, p.length)); }

  resolve(st) {
    const state = this.state.get(st.name);
    if (state === "done") return;
    if (state instanceof SelError) throw state;
    if (state === "busy") throw this.graph.error(`'${st.name}' is defined in terms of itself`, posOf(st));
    this.state.set(st.name, "busy");
    const at = this.graph.at;
    try {
      this.graph.at = posOf(st);
      const root = this.lower(st.body, new Set(st.params ?? []));
      if (st.params === null) this.consts.set(st.name, root);
      else this.fns.set(st.name, { params: st.params, root, line: posOf(st).line, endLine: posOf(st).endLine });
      this.state.set(st.name, "done");
    } catch (e) {
      this.state.set(st.name, e);
      throw e;
    } finally { this.graph.at = at; }
  }

  lower(e, scope) {
    const g = this.graph, saved = g.at;
    g.at = posOf(e);
    const bad = (msg) => { throw g.error(msg, posOf(e)); };
    try {
      switch (e.t) {
        case "Num": return g.num(Number(e.text));
        case "Name": {
          if (scope.has(e.id)) return g.name(e.id);
          const def = this.defs.get(e.id);
          if (def?.params) bad(`'${e.id}' is a function; call it with its arguments: ${e.id}(${def.params.join(", ")})`);
          if (def) { this.resolve(def); return this.consts.get(e.id); }
          return bad(Object.hasOwn(FUNCS, e.id) ? `'${e.id}' needs an argument: ${e.id}(x)` : `'${e.id}' is not defined${e.id === "pi" ? "; add the line  pi = 3.14159265358979" : ""}`);
        }
        case "Neg": return g.neg(this.lower(e.expr, scope));
        case "BinOp": {
          if (!["+", "-", "*", "/"].includes(e.op) && !isPow(e.op)) bad(`cannot lower the operator '${e.op}'`);
          const a = this.lower(e.left, scope), b = this.lower(e.right, scope);
          g.at = posOf(e);
          return g.make(isPow(e.op) ? "pow" : e.op, a, b);
        }
        case "Call": {
          if (e.fn.t !== "Name") bad("only a named function can be called");
          const fn = e.fn.id, def = this.defs.get(fn), args = () => e.args.map((a) => this.lower(a, scope));
          const arity = def ? def.params?.length ?? bad(`'${fn}' is a number, not a function`) : Object.hasOwn(FUNCS, fn) ? 1 : bad(`the function '${fn}' is not defined; the built-in ones are sin, cos, exp and sqrt`);
          if (e.args.length !== arity) bad(`'${fn}' takes ${arity} argument${arity === 1 ? "" : "s"}, not ${e.args.length}`);
          if (!def) { const a = args(); g.at = posOf(e); return g.call(fn, a[0]); }
          this.resolve(def);
          const f = this.fns.get(fn), a = args();
          return g.subst(f.root, new Map(f.params.map((p, i) => [p, a[i]])));
        }
        case "Binder": {
          if (e.kind !== "grad") bad(`cannot lower the binder ${SYMBOL[e.kind] ?? e.kind}; only the gradient '[u] is`);
          if (e.binds.length !== 1 || e.binds[0].t !== "BindVar") bad("differentiate by one variable at a time: '[u] f");
          const v = e.binds[0].name;
          if (!scope.has(v)) bad(`cannot differentiate by '${v}': it is not a parameter of this function`);
          const body = this.lower(e.body, scope);
          g.at = posOf(e);
          return g.diff(body, v);
        }
        case "App": return bad(e.arg.t === "Neg" ? "this reads as a function applied to a negative; put a space after '-' to subtract" : "two values side by side are not lowered; write a * b to multiply, or f(x) to call");
        default: return bad(`cannot lower ${NAMES[e.t] ?? e.t}`);
      }
    } finally { g.at = saved; }
  }

  call(name, ...args) {
    const f = this.fns.get(name), n = Math.max(1, ...args.map((a) => a.length ?? 1));
    return this.graph.evaluate([f.root], Object.fromEntries(f.params.map((p, i) => [p, args[i]])), n)[0];
  }

  /** Whole modules, as CompiledSelFabric.emit_targets() gives them. */
  emitTargets() {
    const head = { webgl2_glsl: "#version 300 es\nprecision highp float;\n", webgpu_wgsl: "", javascript_esm: "" };
    return Object.fromEntries(Object.keys(head).map((t) => [t, head[t] + [...this.fns].map(([n, f]) => emitFunction(this.graph, n, f.params, f.root, t)).join("\n\n") + "\n"]));
  }

  /** The source of the named definitions and all they call, in file order with their comments. */
  slice(names) {
    const need = new Set(), lines = this.source.split("\n");
    const visit = (e) => {
      if (Array.isArray(e)) return e.forEach(visit);
      if (!e || typeof e !== "object") return;
      if (e.t === "Name" && this.defs.has(e.id)) want(e.id);
      Object.values(e).forEach(visit);
    };
    const want = (n) => { if (!need.has(n)) { need.add(n); visit(this.defs.get(n).body); } };
    names.forEach(want);
    let out = "", last = 0;
    for (const d of this.defs.values()) {
      if (!need.has(d.name)) continue;
      let { line, endLine } = posOf(d);
      while (line > 1 && lines[line - 2].startsWith("--")) line--;
      out += (out && line !== last + 1 ? "\n" : "") + lines.slice(line - 1, endLine).join("\n") + "\n";
      last = endLine;
    }
    return out;
  }
}
