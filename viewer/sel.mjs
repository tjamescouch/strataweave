// Lexer and Pratt parser for Selection Calculus: a port of src/strataweave/_sel_ast, rule for rule.
// Nodes are frozen plain objects { t: "BinOp", op, left, right }, so they compare by value as JSON.
// Where a node came from is kept beside the tree, in posOf(node), not in it.

const KEYWORDS = new Set("st where via int all any and or not".split(" "));
const WORD_OPS = { argmin: "@", argmax: "@+" };
const BRACKET_WORDS = { min: "_", max: "^", softmin: "%", softmax: "%-", sum: "+", prod: "*" };   // binders only when glued to '['
const GREEK_CHARS = {
  α: "alpha", β: "beta", γ: "gamma", δ: "delta", ε: "epsilon", ζ: "zeta", η: "eta", θ: "theta", ι: "iota", κ: "kappa",
  μ: "mu", ν: "nu", ξ: "xi", π: "pi", ρ: "rho", σ: "sigma", τ: "tau", υ: "upsilon", φ: "phi", χ: "chi", ψ: "psi", ω: "omega",
  Γ: "Gamma", Δ: "Delta", Θ: "Theta", Λ: "Lambda", Ξ: "Xi", Π: "Pi", Φ: "Phi", Ψ: "Psi", Ω: "Omega",
};
const UNICODE = {
  "‖": ["OP", "||"], λ: ["OP", "\\"], "≤": ["OP", "<="], "≥": ["OP", ">="], "≠": ["OP", "!="], "∼": ["OP", "~"], "→": ["OP", "->"],
  "·": ["OP", "."], "×": ["OP", "*"], "∇": ["OP", "'"], Σ: ["OP", "+"], "∑": ["OP", "+"], "∏": ["OP", "*"],
  "∀": ["KW", "all"], "∃": ["KW", "any"], "∫": ["KW", "int"], "𝔼": ["NAME", "E"], "∞": ["NAME", "inf"], ℝ: ["NAME", "R"], ℤ: ["NAME", "Z"], "𝔹": ["NAME", "B"],
};
const ESCAPES = { a: ["KW", "all"], e: ["KW", "any"], int: ["KW", "int"], inf: ["NAME", "inf"] };
const MULTI_OPS = ["@+", "||", ">>", "**", "..", "<=", ">=", "!=", "->"];
const SINGLE_OPS = new Set("@+-*/^_%'.,;:()[]~=<>&?\\");
const CONTINUATION_OPS = new Set("+ - * / ^ ** . >> & = < <= > >= != .. -> , ( [ ~ : ; \\ @ @+ ?".split(" "));
const CONTINUATION_KWS = new Set(["st", "where", "via", "and", "or", "not"]);

export class SelError extends Error {
  constructor(msg, line, col, length = 1) {
    super(msg);
    this.name = "SelError";
    Object.assign(this, { line, col, length: Math.max(1, length) });
  }
}

const isOp = (t, ...v) => t.kind === "OP" && (!v.length || v.includes(t.value));
const isKw = (t, v) => t.kind === "KW" && t.value === v;
const describe = (t) => t.kind === "NEWLINE" ? "end of line" : t.kind === "EOF" ? "end of input" : `'${t.value}'`;

export function lexLine(text, line) {
  const toks = [];
  const add = (kind, value, at, length) => toks.push({ kind, value, line, col: at + 1, length });
  let i = 0;
  const match = (re) => { re.lastIndex = i; const m = re.exec(text); return m && m[0]; };
  while (i < text.length) {
    const c = String.fromCodePoint(text.codePointAt(i)), at = i;
    if (" \t\r".includes(c)) { i++; continue; }
    if (text.startsWith("--", i)) break;
    if (c === '"') {
      let j = i + 1, buf = "";
      while (j < text.length && text[j] !== '"') {
        if (text[j] === "\\" && j + 1 < text.length) j++;
        buf += text[j++];
      }
      if (j >= text.length) throw new SelError("string is not closed", line, at + 1);
      i = j + 1;
      add("STR", buf, at, i - at);
      continue;
    }
    const num = match(/\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/y);
    if (num) { i += num.length; add("NUM", num, at, num.length); continue; }
    if (/[A-Za-z]/.test(c) || Object.hasOwn(GREEK_CHARS, c)) {
      i++;
      const rest = match(/[A-Za-z0-9_]*/y);
      i += rest.length;
      const word = (GREEK_CHARS[c] ?? c) + rest;
      if (KEYWORDS.has(word)) add("KW", word, at, i - at);
      else if (Object.hasOwn(WORD_OPS, word)) add("OP", WORD_OPS[word], at, i - at);
      else if (Object.hasOwn(BRACKET_WORDS, word) && text[i] === "[") add("OP", BRACKET_WORDS[word], at, i - at);
      else add("NAME", word, at, i - at);
      continue;
    }
    if (c === "$") {
      const m = match(/\$[A-Za-z]+/y);
      if (!m) throw new SelError("'$' must be followed by a name, e.g. $theta", line, at + 1);
      const name = m.slice(1), [kind, value] = Object.hasOwn(ESCAPES, name) ? ESCAPES[name] : ["NAME", name];
      i += m.length;
      add(kind, value, at, m.length);
      continue;
    }
    if (Object.hasOwn(UNICODE, c)) { i += c.length; add(...UNICODE[c], at, c.length); continue; }
    const op = MULTI_OPS.find((o) => text.startsWith(o, i)) ?? (SINGLE_OPS.has(c) ? c : null);
    if (!op) throw new SelError(`unexpected character '${c}'`, line, at + 1);
    i += op.length;
    add("OP", op, at, op.length);
  }
  toks.forEach((t, k) => {
    t.spaceBefore = k === 0 || toks[k - 1].col + toks[k - 1].length !== t.col;
    t.gluedNext = k + 1 < toks.length && toks[k + 1].col === t.col + t.length;
  });
  return toks;
}

export function tokenize(src) {
  const out = [], lines = src.split("\n");
  let depth = 0;
  lines.forEach((text, k) => {
    const toks = lexLine(text, k + 1);
    if (!toks.length) return;
    const prev = out.at(-1);
    if (prev) {
      const continues = (prev.kind === "OP" && CONTINUATION_OPS.has(prev.value)) || (prev.kind === "KW" && CONTINUATION_KWS.has(prev.value));
      if (!(/^[ \t]/.test(text) || depth > 0 || continues)) out.push({ kind: "NEWLINE", value: "\n", line: prev.line, col: prev.col + prev.length, length: 0, spaceBefore: true, gluedNext: false });
    }
    for (const t of toks) {
      if (isOp(t, "(", "[")) depth++;
      else if (isOp(t, ")", "]")) depth = Math.max(0, depth - 1);
      out.push(t);
    }
  });
  out.push({ kind: "EOF", value: "", line: lines.length, col: lines.at(-1).length + 1, length: 0, spaceBefore: true, gluedNext: false });
  return out;
}

const POS = new WeakMap();
/** { line, col, length, endLine } of a node returned by parse(). */
export const posOf = (node) => POS.get(node);

const OP_BINDERS = { "@": "argmin", "@+": "argmax", _: "min", "^": "max", "%": "soft", "%-": "softmax", "+": "sum", "*": "prod", "'": "grad" };
const KW_BINDERS = new Set(["int", "all", "any"]);
const BINARY = { ">>": 10, "&": 20, "=": 40, "!=": 40, "<": 40, "<=": 40, ">": 40, ">=": 40, "..": 45, "+": 50, "-": 50, "*": 60, "/": 60, ".": 65, "^": 80, "**": 80 };
const LOGIC = { or: 30, and: 32 };
const RELOPS = new Set(["=", "!=", "<", "<=", ">", ">="]);
const NONASSOC = new Set([...RELOPS, ".."]);
const TYPE_NAMES = new Set(["R", "Z", "B"]);
const SELECTION_KINDS = new Set(["argmin", "argmax", "min", "max", "soft"]);
const NOT_BP = 34, BODY_BP = 49, QUANT_BODY_BP = 39, NEG_BP = 60, JUXT_BP = 70, POSTFIX_BP = 90;
const isRange = (e) => e?.t === "BinOp" && e.op === "..";

function additiveTerms(e, out = []) {
  if (e.t === "BinOp" && (e.op === "+" || e.op === "-")) { additiveTerms(e.left, out); additiveTerms(e.right, out); } else out.push(e);
  return out;
}

class Parser {
  constructor(src, warnings) {
    this.toks = tokenize(src);
    this.warnings = warnings;
    this.i = 0;
    this.norm = 0;                   // norms open at this nesting level
    this.greedyBodies = new Set();   // bodies a greedy binder swallowed
    this.redBodyStarts = [];         // body starts of the enclosing sum / prod / int
    this.inWhere = false;
    this.inExponent = false;         // 10^-3 x means (10^-3) x
  }

  // ---- utilities
  node(t, fields, tok) {
    for (const v of Object.values(fields)) if (Array.isArray(v)) Object.freeze(v);
    const n = Object.freeze({ t, ...fields });
    POS.set(n, { line: tok.line, col: tok.col, length: tok.length, endLine: this.toks[Math.max(0, this.i - 1)].line });
    return n;
  }
  peek(k = 0) { return this.toks[Math.min(this.i + k, this.toks.length - 1)]; }
  prev() { return this.toks[this.i - 1]; }
  advance() { const t = this.toks[this.i]; if (t.kind !== "EOF") this.i++; return t; }
  error(msg, tok = this.peek()) {
    if ((tok.kind === "EOF" || tok.kind === "NEWLINE") && this.i > 0) {
      const last = this.toks[this.i - 1];      // just past the last real token, not an empty line
      return new SelError(msg, last.line, last.col + last.length);
    }
    return new SelError(msg, tok.line, tok.col, tok.length);
  }
  expectOp(v, what) {
    if (!isOp(this.peek(), v)) throw this.error(`expected '${v}'${what ? " " + what : ""}, found ${describe(this.peek())}`);
    return this.advance();
  }
  expectName() {
    if (this.peek().kind !== "NAME") throw this.error(`expected a name, found ${describe(this.peek())}`);
    return this.advance().value;
  }
  delimited(fn) {                    // brackets start a fresh norm and exponent context
    const saved = [this.norm, this.inExponent];
    this.norm = 0;
    this.inExponent = false;
    try { return fn(); } finally { [this.norm, this.inExponent] = saved; }
  }
  commaList(item) {
    const items = [item()];
    while (isOp(this.peek(), ",")) { this.advance(); items.push(item()); }
    return items;
  }
  binderKind() {
    const t = this.peek(), glued = t.gluedNext && isOp(this.peek(1), "[");
    if (t.kind === "OP") {
      if (t.value === "@" || t.value === "@+") return OP_BINDERS[t.value];
      if (glued && Object.hasOwn(OP_BINDERS, t.value)) return OP_BINDERS[t.value];
    } else if (t.kind === "KW" && glued && KW_BINDERS.has(t.value)) return t.value;
    else if (t.kind === "NAME" && glued && ["E", "lse", "logsumexp"].includes(t.value)) return t.value === "E" ? "E" : "lse";
    return null;
  }

  // ---- program
  program() {
    const stmts = [];
    for (;;) {
      while (this.peek().kind === "NEWLINE") this.advance();
      if (this.peek().kind === "EOF") return stmts;
      stmts.push(this.statement());
      const t = this.peek();
      if (t.kind !== "NEWLINE" && t.kind !== "EOF") {
        if (isOp(t, "%")) throw this.error("'%' is the softmin binder; for a remainder use mod(x, n)");
        throw this.error(`unexpected ${describe(t)}; expected end of statement`);
      }
    }
  }
  statement() {
    const t = this.peek();
    if (t.kind === "NAME" && isKw(this.peek(1), "via")) return this.strategy();
    if (t.kind === "NAME" && t.value !== "E" && isOp(this.peek(1), ":")) {
      const name = this.advance().value;
      this.advance();
      return this.node("TypeDecl", { name, type: this.type() }, t);
    }
    const start = this.i, lhs = this.tryLhs();
    if (lhs && isOp(this.peek(), "=", "?")) {
      const [name, params, index] = lhs;
      if (isOp(this.peek(), "?")) {
        if (params === null || index !== null) throw this.error("a module needs a parameter list: name(args) ? W[m, n] = ...");
        this.advance();
        const decls = this.decls();
        this.expectOp("=", "after the module's parameters");
        const body = this.expr(0);
        return this.node("Module", { name, params, decls, body, where: this.where() }, t);
      }
      this.advance();
      const body = this.expr(0);
      return this.node("Def", { name, params, index, body, where: this.where() }, t);
    }
    this.i = start;
    return this.node("ExprStmt", { expr: this.expr(0) }, t);
  }
  tryLhs() {                         // name, name(a, b), name[i], name(a)[i], or null without consuming
    const t = this.peek(), save = this.i;
    if (t.kind !== "NAME" || t.value === "E") return null;
    this.advance();
    let params = null, index = null;
    if (isOp(this.peek(), "(") && t.gluedNext) {
      params = this.nameList(")");
      if (params === null) { this.i = save; return null; }
    }
    if (isOp(this.peek(), "[") && this.prev().gluedNext) {
      this.advance();
      try { index = this.delimited(() => this.indexItems()); } catch (e) {
        if (!(e instanceof SelError)) throw e;
        this.i = save;
        return null;
      }
    }
    return [t.value, params, index];
  }
  indexItems() {
    if (isOp(this.peek(), "]")) { this.advance(); return []; }
    const items = this.commaList(() => {
      const t = this.peek();
      if (t.kind === "NAME" && isOp(this.peek(1), ":")) {
        this.advance();
        this.advance();
        return this.node("BindIn", { name: t.value, domain: this.expr(0) }, t);
      }
      return this.expr(0);
    });
    this.expectOp("]");
    return items;
  }
  nameList(close) {
    this.advance();
    if (isOp(this.peek(), close)) { this.advance(); return []; }
    const names = [];
    for (;;) {
      if (this.peek().kind !== "NAME") return null;
      names.push(this.advance().value);
      if (isOp(this.peek(), ",")) { this.advance(); continue; }
      if (isOp(this.peek(), close)) { this.advance(); return names; }
      return null;
    }
  }
  decls() {
    return this.commaList(() => {
      const t = this.peek(), name = this.expectName();
      if (!isOp(this.peek(), "[")) throw this.error(`parameter '${name}' needs a shape, e.g. ${name}[m, n]`);
      return this.node("Decl", { name, shape: this.shape() }, t);
    });
  }
  where() {
    if (!isKw(this.peek(), "where")) return [];
    this.advance();
    const saved = this.inWhere;
    this.inWhere = true;
    try {
      const defs = [this.whereDef()];
      for (;;) {
        if (isOp(this.peek(), ",")) this.advance();
        else if (!this.startsDefinitionLine()) return defs;
        defs.push(this.whereDef());
      }
    } finally { this.inWhere = saved; }
  }
  startsDefinitionLine() {
    const t = this.peek(), save = this.i;
    if (t.kind !== "NAME" || save === 0 || this.toks[save - 1].line >= t.line) return false;
    try { return this.tryLhs() !== null && isOp(this.peek(), "="); } finally { this.i = save; }
  }
  whereDef() {
    const t = this.peek(), lhs = this.tryLhs();
    if (!lhs || !isOp(this.peek(), "=")) throw this.error("expected a definition (name = ...) after 'where'");
    this.advance();
    const [name, params, index] = lhs;
    return this.node("Def", { name, params, index, body: this.expr(0), where: [] }, t);
  }
  strategy() {
    const t = this.advance();
    this.advance();                  // via
    let solver = this.value();
    while (isOp(this.peek(), ">>")) { const op = this.advance(); solver = this.node("BinOp", { op: ">>", left: solver, right: this.value() }, op); }
    const options = [];
    let key = null;
    for (;;) {
      const at = this.peek();
      if (at.kind === "NAME") key = this.advance().value;
      else if (key !== null && isOp(at, ",") && this.peek(1).kind === "NAME" && isOp(this.peek(2), ":")) this.advance();
      else break;
      let target = null;
      if (this.peek().kind === "NAME" && isOp(this.peek(1), ":")) { target = this.advance().value; this.advance(); }
      options.push(this.node("Option", { key, target, value: this.value() }, at));
    }
    return this.node("Strategy", { target: t.value, solver, options }, t);
  }
  value() {
    const v = this.expr(POSTFIX_BP - 1);
    if (!isOp(this.peek(), "..")) return v;
    const op = this.advance();
    return this.node("BinOp", { op: "..", left: v, right: this.expr(POSTFIX_BP - 1) }, op);
  }

  // ---- types
  type() {
    const t = this.peek();
    let base;
    if (isOp(t, "[")) base = this.node("TShape", { shape: this.shape() }, t);
    else if (isOp(t, "(")) {
      this.advance();
      const items = this.commaList(() => this.type());
      this.expectOp(")", "to close the tuple type");
      base = this.node("TTuple", { items }, t);
    } else if (t.kind === "NAME" && TYPE_NAMES.has(t.value)) {
      this.advance();
      base = this.node("TBase", { name: t.value, shape: isOp(this.peek(), "[") && t.gluedNext ? this.shape() : null }, t);
    } else if (t.kind === "NAME" && t.gluedNext && isOp(this.peek(1), "[")) {
      this.advance();
      this.advance();
      const args = this.commaList(() => this.type());
      this.expectOp("]", "to close the type arguments");
      base = this.node("TGeneric", { name: t.value, args }, t);
    } else {
      base = t.kind !== "EOF" && !isOp(t, ")") && !isOp(t, "]") ? this.expr(0) : null;
      if (!isRange(base)) throw this.error(`expected a type (R, R[n], [m, n], R -> R, 0..1 -> R), found ${describe(t)}`);
    }
    if (isOp(this.peek(), "->")) { this.advance(); return this.node("TFun", { arg: base, res: this.type() }, t); }
    return base;
  }
  shape() { this.expectOp("["); return this.delimited(() => this.exprList("]")); }

  // ---- expressions
  expr(rbp) {
    let left = this.nud();
    for (;;) {
      const [lbp, action] = this.ledInfo();
      if (lbp <= rbp) return left;
      left = this.led(left, lbp, action);
    }
  }
  exprList(close, item = () => this.expr(0)) {
    if (isOp(this.peek(), close)) { this.advance(); return []; }
    const items = this.commaList(item);
    this.expectOp(close);
    return items;
  }
  indexEntry() {
    const t = this.peek();
    if (isOp(t, ":")) { this.advance(); return this.node("All", {}, t); }
    return this.expr(0);
  }
  ledInfo() {
    const t = this.peek(), v = t.value;
    if (t.kind === "NEWLINE" || t.kind === "EOF") return [0];
    if (this.inWhere && this.startsDefinitionLine()) return [0];
    if (t.kind === "NAME" || t.kind === "NUM" || t.kind === "STR") return [JUXT_BP, "juxt"];
    if (t.kind === "KW") return Object.hasOwn(LOGIC, v) ? [LOGIC[v], "binary"] : this.binderKind() ? [JUXT_BP, "juxt"] : [0];
    if (v === "-" && t.spaceBefore && t.gluedNext) return [JUXT_BP, "negjuxt"];     // f -x: apply f to (-x)
    if (v === "'" && !t.spaceBefore) return [POSTFIX_BP, "deriv"];
    if (v === "[") return [POSTFIX_BP, "index"];
    if (v === "(") return t.spaceBefore ? [JUXT_BP, "juxt"] : [POSTFIX_BP, "call"];
    if (v === "||") return this.norm > 0 ? [0] : [JUXT_BP, "juxt"];
    if (this.binderKind()) return [JUXT_BP, "juxt"];
    if (Object.hasOwn(BINARY, v)) return [BINARY[v], "binary"];
    return v === "?" || v === "\\" ? [JUXT_BP, "juxt"] : [0];
  }
  led(left, lbp, action) {
    if (action === "juxt") { const at = this.peek(); return this.node("App", { fn: left, arg: this.expr(JUXT_BP) }, at); }
    const t = this.advance(), op = t.value;
    if (action === "binary") {
      const power = op === "^" || op === "**", saved = this.inExponent;
      if (power) this.inExponent = true;
      let right;
      try { right = this.expr(power ? lbp - 1 : lbp); } finally { this.inExponent = saved; }
      const nxt = this.peek();
      if (NONASSOC.has(op) && nxt.kind === "OP" && NONASSOC.has(nxt.value) && BINARY[nxt.value] === lbp) throw this.error(`'${op}' and '${nxt.value}' cannot be chained; add parentheses`, nxt);
      return this.node("BinOp", { op, left, right }, t);
    }
    if (action === "negjuxt") return this.node("App", { fn: left, arg: this.node("Neg", { expr: this.expr(JUXT_BP) }, t) }, t);
    if (action === "deriv") return this.node("Deriv", { expr: left }, t);
    if (action === "index") return this.node("Index", { base: left, args: this.delimited(() => this.exprList("]", () => this.indexEntry())) }, t);
    return this.node("Call", { fn: left, args: this.delimited(() => this.exprList(")")) }, POS.get(left));
  }
  nud() {
    const kind = this.binderKind();
    if (kind) return this.binder(kind);
    const t = this.advance(), v = t.value;
    if (t.kind === "NUM") return this.node("Num", { text: v }, t);
    if (t.kind === "STR") return this.node("Str", { value: v }, t);
    if (t.kind === "NAME") {
      if (v === "E") throw this.error("'E' is reserved for expectation: write E[x ~ D] f", t);
      return this.node("Name", { id: v }, t);
    }
    if (t.kind === "KW") {
      if (v === "not") return this.node("Not", { expr: this.expr(NOT_BP) }, t);
      throw this.error(`unexpected keyword '${v}'`, t);
    }
    if (t.kind === "OP") {
      if (v === "?") return this.node("Param", { name: this.expectName() }, t);
      if (v === "[") return this.node("Vec", { items: this.delimited(() => this.exprList("]")) }, t);
      if (v === "(") return this.delimited(() => this.paren(t));
      if (v === "||") return this.normExpr(t);
      if (v === "-") return this.node("Neg", { expr: this.expr(this.inExponent ? JUXT_BP : NEG_BP) }, t);
      if (v === "\\") return this.lambda(t);
    }
    throw this.error(`expected an expression, found ${describe(t)}`, t);
  }
  paren(open) {
    if (isOp(this.peek(), ")")) { this.advance(); return this.node("Tup", { items: [] }, open); }
    const items = this.commaList(() => this.expr(0));
    this.expectOp(")");
    return items.length === 1 ? items[0] : this.node("Tup", { items }, open);
  }
  normExpr(open) {
    this.norm++;
    const expr = this.expr(0);
    this.norm--;
    const close = this.peek();
    if (!isOp(close, "||")) throw this.error(`norm opened here is not closed (found ${describe(close)})`, open);
    this.advance();
    let sub = null;
    if (close.gluedNext && isOp(this.peek(), "_") && this.peek().gluedNext && this.peek(1).kind === "NUM") { this.advance(); sub = this.advance().value; }
    return this.node("Norm", { expr, sub }, open);
  }
  lambda(t) {
    const params = [];
    while (this.peek().kind === "NAME") params.push(this.advance().value);
    if (!params.length) throw this.error("a lambda needs at least one parameter: \\x. body");
    this.expectOp(".", "after the lambda's parameters");
    const saved = this.inExponent;
    this.inExponent = false;
    try { return this.node("Lambda", { params, body: this.expr(0) }, t); } finally { this.inExponent = saved; }
  }
  binder(kind) {
    const negate = kind === "softmax";          // softmax[a] e is %[a] -e
    if (negate) kind = "soft";
    const opener = this.advance();
    let binds = [], temp = null, bare = true;
    if (opener.gluedNext && isOp(this.peek(), "[")) {
      this.advance();
      bare = false;
      [binds, temp] = this.delimited(() => this.binds());
      this.expectOp("]", "to close the binder");
    }
    const start = this.i, saved = this.inExponent, multiplies = ["sum", "prod", "int"].includes(kind);
    this.inExponent = false;
    if (multiplies) this.redBodyStarts.push(start);
    let body;
    try { body = this.expr(kind === "all" || kind === "any" ? QUANT_BODY_BP : BODY_BP); } finally {
      this.inExponent = saved;
      if (multiplies) this.redBodyStarts.pop();
    }
    if (!this.spanWrapped(start, this.i)) this.checkReductionBody(kind, binds, body, opener);
    if (negate) body = this.node("Neg", { expr: body }, opener);
    let constraints = [];
    if (SELECTION_KINDS.has(kind) && isKw(this.peek(), "st")) { this.advance(); constraints = this.commaList(() => this.expr(0)); }
    return this.node("Binder", { kind, binds, body, temp, constraints, bare }, opener);
  }
  endsInGreedyAdditive(e) {
    for (let k = 0; k < 16; k++) {
      if (e.t === "Binder" && this.greedyBodies.has(e.body)) return true;
      if (e.t === "Neg") e = e.expr;
      else if (e.t === "BinOp" && ["*", "/", "^", "**"].includes(e.op)) e = e.right.t === "Num" ? e.left : e.right;
      else if (e.t === "App") e = e.arg;
      else if (e.t === "Binder") e = e.body;
      else return false;
    }
    return false;
  }
  spanWrapped(start, end) {                     // were the tokens [start, end) one parenthesized group?
    if (end <= start || !isOp(this.toks[start], "(")) return false;
    for (let k = start, depth = 0; k < end; k++) {
      if (isOp(this.toks[k], "(", "[")) depth++;
      else if (isOp(this.toks[k], ")", "]")) depth--;
      if (depth === 0 && k < end - 1) return false;
    }
    return true;
  }
  checkReductionBody(kind, binds, body, opener) {
    if (!["sum", "prod", "int", "min", "max", "soft", "lse", "grad", "E"].includes(kind)) return;
    const terms = additiveTerms(body), sym = { sum: "+", prod: "*", int: "int" }[kind];
    if (["min", "max", "soft", "lse", "E"].includes(kind)) {
      if (isOp(this.peek(), ")")) {             // a ')' whose '(' is inside the enclosing reduction makes the grouping explicit
        let k = this.i - 1;
        for (let depth = 0; k >= 0; k--) {
          if (isOp(this.toks[k], ")", "]")) depth++;
          else if (isOp(this.toks[k], "(", "[") && depth-- === 0) break;
        }
        if (!this.redBodyStarts.length || k >= this.redBodyStarts.at(-1)) return;
      }
      if (terms.length >= 2 || this.endsInGreedyAdditive(terms[0])) this.greedyBodies.add(body);
      return;
    }
    if (!binds.length || !binds.every((b) => b.t === "BindVar" || b.t === "BindIn")) return;
    const idx = [...new Set(binds.map((b) => b.name))].sort().join(", ");
    if (terms.length < 2) {
      if (sym && this.endsInGreedyAdditive(terms[0])) throw this.error(`the body of ${sym}[${idx}] ends in a reduction that reaches across '+' or '-', so the trailing term is summed once per index: parenthesize the inner body, or write (${sym}[${idx}] ...) + ... to keep the trailing term outside`, opener);
      return;
    }
    if (sym) throw this.error(`the body of ${sym}[${idx}] reaches across '+' or '-': write ${sym}[${idx}] (...) to reduce over the whole sum, or (${sym}[${idx}] ...) + ... to stop the reduction first`, opener);
    this.warnings.push(new SelError(`the body of '[${idx}] extends across '+' and '-', so the whole sum is differentiated; write ('[${idx}] ...) + ... to differentiate one term, or '[${idx}] (...) if the sum is meant`, opener.line, opener.col, opener.length));
  }
  binds() {
    if (isOp(this.peek(), "]")) return [[], null];
    const binds = [this.bind()];
    let temp = null;
    for (;;) {
      if (isOp(this.peek(), ",")) { this.advance(); binds.push(this.bind()); continue; }
      if (isOp(this.peek(), ";")) { this.advance(); temp = this.expr(0); }
      return [binds, temp];
    }
  }
  bind() {
    const at = this.peek();
    if (isOp(at, "(")) {
      this.advance();
      const names = this.commaList(() => this.expectName());
      this.expectOp(")");
      this.expectOp("~", "after a tuple pattern");
      return this.node("BindDraw", { names, dist: this.expr(0), tupled: true }, at);
    }
    const name = this.expectName(), t = this.peek();
    if (isOp(t, "~")) { this.advance(); return this.node("BindDraw", { names: [name], dist: this.expr(0), tupled: false }, at); }
    if (isOp(t, ":")) {
      this.advance();
      const nxt = this.peek();
      if (isOp(nxt, "[") || (nxt.kind === "NAME" && TYPE_NAMES.has(nxt.value))) {
        const type = this.type(), rel = this.peek();
        if (rel.kind === "OP" && RELOPS.has(rel.value)) { this.advance(); return this.node("BindRel", { name, op: rel.value, expr: this.expr(0), type }, at); }
        return this.node("BindType", { name, type }, at);
      }
      if (isOp(nxt, "(")) {                     // u: (R, R) -> R
        const save = this.i;
        try {
          const type = this.type();
          if (type.t === "TFun") return this.node("BindType", { name, type }, at);
        } catch (e) { if (!(e instanceof SelError)) throw e; }
        this.i = save;
      }
      const dom = this.expr(0);
      if (isRange(dom) && isOp(this.peek(), "->")) { this.advance(); return this.node("BindType", { name, type: this.node("TFun", { arg: dom, res: this.type() }, at) }, at); }
      return this.node("BindIn", { name, domain: dom }, at);
    }
    if (t.kind === "OP" && RELOPS.has(t.value)) { this.advance(); return this.node("BindRel", { name, op: t.value, expr: this.expr(0), type: null }, at); }
    return this.node("BindVar", { name }, at);
  }
}

function guarded(fn) {
  try { return fn(); } catch (e) {
    if (e instanceof RangeError) throw new SelError("the source is nested too deeply to parse", 1, 1);
    throw e;
  }
}

/** Parse a program into a list of frozen statement nodes. Throws SelError; appends SelErrors that are only warnings. */
export const parse = (src, warnings = []) => guarded(() => new Parser(src, warnings).program());

/** Parse one expression. */
export const parseExpr = (src, warnings = []) => guarded(() => {
  const p = new Parser(src, warnings), e = p.expr(0);
  if (p.peek().kind !== "NEWLINE" && p.peek().kind !== "EOF") throw p.error(`unexpected ${describe(p.peek())} after expression`);
  return e;
});
