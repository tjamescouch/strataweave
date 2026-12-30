// Joins a compiled buffer to a view: picks the height function, differentiates it, and writes the sel_* source the shaders call.
// What the buffer does not define (sky, strata, water, ground detail) comes from the stock world_fabric.sel.
import { emitBody, emitFunction, SelError } from "./compiler.mjs";
import { extraRange } from "./presets.mjs";
import { assemble, extraSlot, MAX_EXTRAS, TRIG, toGLSL } from "./shaders.mjs";

const UNIFORM = { "@phase": "U.anim.x", "@seed": "U.anim.y", "@time": "U.anim.z", "@a": "p_a", "@b": "p_b" };
const SKY = { sky_rayleigh_channel: 3, sky_cloud_field: 3, sky_aurora_ribbon: 2, strata_channel: 4 };
export const TERRAIN_SPAN = 2800;

/** Functions a view can show: those of two or more parameters. The one it should start with comes first. */
export function heightChoices(fabric, view) {
  const all = [...fabric.fns].filter(([, f]) => f.params.length >= 2), pair = view === "terrain" ? "x,z" : "u,v";
  const score = ([n, f]) => (f.params.slice(0, 2).join() === pair ? 4 : 0) + (/(^h$|height|manifold|psi|weave$|terrain_seeded)/.test(n) ? 2 : 0) - (/_(du|dv|dx|dz)$|curl|laplacian/.test(n) ? 3 : 0);
  return all.map((e, i) => [score(e), i, e[0]]).sort((a, b) => b[0] - a[0] || b[1] - a[1]).filter(([s]) => view !== "terrain" || s >= 4).map(([, , n]) => n);
}

/** Whether two expressions have the same values, within 1e-6 of the largest, at points spread over the parameters' ranges.
    Where the derivative has a value the declared one must have one too; where it has none there is nothing to compare.
    exp(x) / (1 + exp(x))^2 has a value however large x is, though a float64 gives none past 709, and few digits just short of its smallest:
    points that do not agree outright are worked out again with wider numbers. */
function agree(graph, derivative, declared, view) {
  if (derivative === declared) return true;
  const n = 1000, env = {};
  let state = 1;
  const random = () => { state = Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0; return ((state ^ (state >>> 13)) >>> 0) / 4294967296; };
  for (const v of graph.variables([derivative, declared])) {
    const [lo, hi] = v === "@a" || v === "@b" ? (view === "terrain" ? [-TERRAIN_SPAN / 2, TERRAIN_SPAN / 2] : [0, 2 * Math.PI]) : { "@phase": [0, 40], "@seed": [0, 99], "@time": [0, 60] }[v] ?? extraRange(v).slice(1, 3);
    env[v] = Float64Array.from({ length: n }, () => lo + (hi - lo) * random());
  }
  const [x, y] = graph.evaluate([derivative, declared], env, n);
  let gap = 0, largest = 0;
  const compare = (p, q) => { gap = Math.max(gap, Math.abs(p - q)); largest = Math.max(largest, Math.abs(p), Math.abs(q)); };
  const far = [];
  for (let i = 0; i < n; i++) if (Number.isFinite(x[i]) && Math.abs(x[i] - y[i]) <= 1e-6 * Math.abs(x[i])) compare(x[i], y[i]); else far.push(i);
  if (far.length) {
    const [[xm, xe], [ym, ye]] = graph.evaluateWide([derivative, declared], Object.fromEntries(Object.entries(env).map(([k, v]) => [k, Float64Array.from(far, (i) => v[i])])), far.length);
    for (let i = 0; i < far.length; i++) {
      const a = x[far[i]], b = y[far[i]];
      if (!Number.isFinite(xm[i]) || !Number.isFinite(ym[i])) {
        if (Number.isFinite(a) && Number.isFinite(b)) compare(a, b);
        else if (Number.isNaN(ym[i]) && (Number.isFinite(xm[i]) || Number.isFinite(a))) return false;
        continue;
      }
      const p = xm[i] * 2 ** xe[i], q = ym[i] * 2 ** ye[i], by = ye[i] - xe[i];
      if (Number.isFinite(p) && Number.isFinite(q)) compare(p, q);
      else if (Math.abs(by) > 2 || Math.abs(xm[i] - ym[i] * 2 ** by) > 1e-6 * Math.abs(xm[i])) return false;      // too large for one scale: each against its own
    }
  }
  return gap <= 1e-6 * largest;
}

export function link(fabric, stock, view, height) {
  const extras = [], warnings = [], borrowed = [], error = (msg, f) => new SelError(msg, f?.line ?? 1, 1);
  const read = (v) => {
    if (v in UNIFORM) return UNIFORM[v];
    let i = extras.indexOf(v);
    if (i < 0) { i = extras.push(v) - 1; if (i >= MAX_EXTRAS) throw error(`more than ${MAX_EXTRAS} parameters besides the coordinates, phase, seed and time`); }
    return extraSlot(i);
  };
  // a function's root with its first two parameters as the coordinates and the rest as uniforms
  const bind = (from, name) => {
    const f = from.fns.get(name), g = from.graph;
    return g.subst(f.root, new Map(f.params.map((p, i) => [p, g.name(i < 2 ? "@" + "ab"[i] : ["phase", "seed", "time"].includes(p) ? "@" + p : p)])));
  };
  const bundle = (graph, name, struct, fields) => {
    const { lines, exprs } = emitBody(graph, Object.values(fields), "webgpu_wgsl", read);
    return `struct ${struct} { ${Object.keys(fields).map((k) => `${k}: f32,`).join(" ")} };\nfn ${name}(p_a: f32, p_b: f32) -> ${struct} {\n${lines.join("\n")}\n  return ${struct}(${exprs.join(", ")});\n}`;
  };
  const from = (name, fits, takes) => {
    const own = fabric.fns.get(name);
    if (own && fits(own.params.length)) return fabric;
    borrowed.push(name);
    if (!own) return stock;
    warnings.push(error(`this view calls ${name} with ${takes}, so it uses the built-in one`, own));
    return stock;
  };

  const own = height && fabric.fns.has(height) ? fabric : view === "terrain" ? stock : null;
  if (!own) throw error("define a surface of two coordinates to see it, for example  h(u, v) = 0.3 * sin(3.0 * u) * cos(2.0 * v)");
  const name = own === fabric ? height : "terrain_seeded", f = own.fns.get(name), g = own.graph, h = bind(own, name);
  g.at = f;
  const used = g.variables([h]);
  f.params.slice(2).filter((p) => used.has(p)).forEach(read);        // sliders in the order the function lists them
  const hu = g.diff(h, "@a"), hv = g.diff(h, "@b"), zero = g.num(0);
  const lap = view === "caustics" ? g.plus(g.diff(hu, "@a"), g.diff(hv, "@b")) : zero;

  // A declared gradient that is not the gradient would otherwise be ignored in silence. It may be written another way, so the values decide.
  const base = name.replace(/_(height|manifold|seeded|weave|psi)$/, "");
  for (const [suffix, d] of [["du", hu], ["dv", hv], ["dx", hu], ["dz", hv]]) for (const stem of new Set([base, name])) {
    const own2 = own.fns.get(`${stem}_${suffix}`);
    if (own2?.params.length >= 2 && !agree(g, d, bind(own, `${stem}_${suffix}`), view)) warnings.push(error(`${stem}_${suffix} is not the derivative of ${name}; the normals use the derivative`, own2));
  }

  const find = (...names) => names.find((n) => own.fns.get(n)?.params.length >= 2);
  const surface = view !== "terrain", rustFn = surface && find(`${base}_rust`), mottle = rustFn && find("concrete_mottle"), toneFn = surface && find(`${base}_tone`, "tone");
  const tone = rustFn ? (mottle ? g.plus(g.num(0.5), g.times(g.num(0.5), bind(own, mottle))) : g.num(0.5)) : toneFn ? bind(own, toneFn) : zero;
  const rust = rustFn ? bind(own, rustFn) : zero;
  const parts = [
    `const HAS_TONE: f32 = ${rustFn || toneFn ? "1.0" : "0.0"};`,
    bundle(g, "sel_surface", "SelSurface", { h, hu, hv, lap, tone, rust }),
  ];
  for (const [n, arity] of Object.entries(SKY)) {
    const src = from(n, (k) => k === arity, `${arity} arguments`), fn = src.fns.get(n);
    parts.push(emitFunction(src.graph, n, fn.params, fn.root, "webgpu_wgsl"));
  }
  if (view === "terrain") {
    const w = from("water", (k) => k >= 2, "two coordinates"), wh = bind(w, "water"), d = from("fbm_weave", (k) => k >= 2, "two coordinates"), dh = bind(d, "fbm_weave");
    parts.push(bundle(w.graph, "sel_water", "SelWater", { h: wh, hx: w.graph.diff(wh, "@a"), hz: w.graph.diff(wh, "@b") }));
    parts.push(bundle(d.graph, "sel_weave", "SelWeave", { h: dh, hu: d.graph.diff(dh, "@a"), hv: d.graph.diff(dh, "@b") }));
  }
  const sel = TRIG + parts.join("\n\n").replace(/\b(sin|cos)\(/g, "sel_$1("), sea = fabric.consts.get("sea_level");
  return {
    view, height: name, stock: own === stock && own !== fabric, extras, warnings, sel, selGLSL: toGLSL(sel), ...assemble(view, sel, extras.length),
    seaLevel: sea !== undefined ? fabric.graph.value(sea) : stock.graph.value(stock.consts.get("sea_level")),
    operations: g.order([h, hu, hv, lap, tone]).length,
    /** Height, its two slopes and its laplacian in float64 over n points. env: "@a", "@b", "@phase", "@seed", "@time" and the extras by name. */
    evaluate: (env, n) => g.evaluate([h, hu, hv, lap], env, n),
    /** The same for what the maps show: height, slopes, tone and rust. */
    evaluateMaps: (env, n) => g.evaluate([h, hu, hv, tone, rust], env, n),
    /** What the maps take from the built-in file. */
    builtin: [...(own === stock ? [name] : []), ...borrowed.filter((n) => n === "strata_channel" || n === "fbm_weave"), ...(view === "terrain" && sea === undefined ? ["sea_level"] : [])],
  };
}
