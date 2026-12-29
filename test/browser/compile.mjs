// Runs the browser's compiler in node: a JSON job on stdin, a JSON answer on stdout.
import { Fabric } from "../../viewer/compiler.mjs";
import { parse } from "../../viewer/sel.mjs";
import { link } from "../../viewer/link.mjs";
import { BIOMES, SURFACES } from "../../viewer/palettes.mjs";
import { PRESETS, presetText } from "../../viewer/presets.mjs";

let text = "";
for await (const c of process.stdin) text += c;
const job = JSON.parse(text), plain = (v) => Number.isFinite(v) ? v : String(v), said = (e) => ({ message: e.message, line: e.line, col: e.col });

const JOBS = {
  parse: ({ sources }) => sources.map((s) => { try { return { ast: parse(s) }; } catch (e) { if (e.name !== "SelError") throw e; return { error: said(e) }; } }),
  // calls: [name, [argument arrays]]
  evaluate: ({ source, calls }) => {
    const f = new Fabric(source);
    return { errors: f.errors.map(said), warnings: f.warnings.map(said), names: [...f.fns.keys()], values: calls.map(([n, a]) => [...f.call(n, ...a.map((x) => Float64Array.from(x)))].map(plain)) };
  },
  diagnose: ({ sources }) => sources.map((s) => { const f = new Fabric(s); return { errors: f.errors.map(said), warnings: f.warnings.map(said) }; }),
  module: ({ source, calls }) => import(`data:text/javascript,${encodeURIComponent(new Fabric(source).emitTargets().javascript_esm)}`).then((m) => ({ names: Object.keys(m), values: calls.map(([n, a]) => a[0].map((_, i) => plain(m[`sel_${n}`](...a.map((x) => x[i]))))) })),
  data: ({ source }) => {
    const stock = new Fabric(source);
    return { biomes: BIOMES, surfaces: SURFACES, presets: Object.fromEntries(Object.entries(PRESETS).map(([k, p]) => {
      const t = presetText(k, stock), f = new Fabric(t), l = f.ok ? link(f, stock, p.view, p.height) : null;
      return [k, { errors: f.errors.map(said), warnings: [...f.warnings, ...(l?.warnings ?? [])].map(said), stock: l?.stock, shaders: l ? [l.wgsl, ...Object.values(l.glsl).flat()] : [] }];
    })) };
  },
  link: ({ source, stock, view, height }) => { const l = link(new Fabric(source), new Fabric(stock), view, height); return { warnings: l.warnings.map(said), extras: l.extras, seaLevel: l.seaLevel }; },
};
console.log(JSON.stringify(await JOBS[job.kind](job)));
