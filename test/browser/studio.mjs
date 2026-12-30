// Drives the real studio page in a frame, as /job asks, and posts what happened to /answer for test/test_studio.py to judge.
import { OFFSETS, toGLSL, TRIG, UNIFORM_FLOATS } from "/viewer/shaders.mjs";
import { PRESETS } from "/viewer/presets.mjs";

const job = await (await fetch("/job")).json(), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (path, body) => fetch(path, { method: "POST", body });
const errors = [];

async function until(what, test, ms = 90000) {
  for (const end = performance.now() + ms; ;) {
    const got = test();
    if (got) return got;
    if (performance.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(10);
  }
}

async function open(query, w, h, beside = false) {
  const f = Object.assign(document.createElement("iframe"), { width: w, height: h, src: `/viewer/?backend=${job.backend}&${query}` });
  if (beside) document.body.append(f); else document.body.replaceChildren(f);
  await new Promise((r) => { f.onload = r; });
  const win = f.contentWindow, $ = (id) => f.contentDocument.getElementById(id);
  win.addEventListener("error", (e) => errors.push(e.message));
  win.addEventListener("unhandledrejection", (e) => errors.push(String(e.reason)));
  win.console.error = (...a) => errors.push(a.map(String).join(" "));
  await until("the first picture", () => {
    if ($("backend").textContent === "Not running") throw new Error($("status").textContent);
    return win.studio?.live;
  });
  const s = win.studio;
  s.state.animate = false;
  await s.idle();
  return { f, win, $, s };
}
const type = ({ $, win }, text) => { $("source").value = text; $("source").dispatchEvent(new win.Event("input", { bubbles: true })); };
const show = async ({ s }, key) => { s.openPreset(key); await s.idle(); };
const change = ({ win }, el, value, type = "change") => { if (value !== null) el.value = value; el.dispatchEvent(new win.Event(type, { bubbles: true })); };

/** Mean brightness and how much it varies, from the picture on the canvas. shown is how much it varies as other parts of the page get it. */
const readable = new WeakSet();
async function look({ s }) {
  const { backend, canvas } = s, small = (from) => {
    const g = Object.assign(document.createElement("canvas"), { width: 96, height: 64 }).getContext("2d", { willReadFrequently: true });
    g.drawImage(from, 0, 0, 96, 64);
    const d = g.getImageData(0, 0, 96, 64).data, y = [];
    for (let i = 0; i < d.length; i += 4) y.push((d[i] + d[i + 1] + d[i + 2]) / 3);
    const mean = y.reduce((a, b) => a + b) / y.length;
    return { mean, deviation: Math.sqrt(y.reduce((a, b) => a + (b - mean) ** 2, 0) / y.length), pixels: [...d].filter((_, i) => i % 4 < 3) };
  };
  backend.draw(s.live.program, s.uniforms());
  const page = small(canvas);
  if (backend.name !== "WebGPU") return { ...page, shown: page.deviation };
  // Some software adapters draw the canvas and then hand the page a blank copy, so the picture is read from the canvas's own texture
  const { device, context, format } = backend, { width, height } = canvas, pitch = Math.ceil(width / 64) * 256;
  if (!readable.has(context)) { context.configure({ device, format, alphaMode: "opaque", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }); readable.add(context); }
  const buffer = device.createBuffer({ size: pitch * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }), enc = device.createCommandEncoder();
  backend.draw(s.live.program, s.uniforms());
  enc.copyTextureToBuffer({ texture: context.getCurrentTexture() }, { buffer, bytesPerRow: pitch }, [width, height]);
  device.queue.submit([enc.finish()]);
  await buffer.mapAsync(GPUMapMode.READ);
  const from = new Uint8Array(buffer.getMappedRange()), image = new ImageData(width, height), [r, b] = format.startsWith("bgra") ? [2, 0] : [0, 2];
  for (let y = 0, o = 0; y < height; y++) for (let x = 0, k = y * pitch; x < width; x++, k += 4, o += 4) image.data.set([from[k + r], from[k + 1], from[k + b], 255], o);
  buffer.destroy();
  const whole = Object.assign(document.createElement("canvas"), { width, height });
  whole.getContext("2d").putImageData(image, 0, 0);
  return { ...small(whole), shown: page.deviation };
}

/** The raw values the shader computes: map 1 is (normal, height), map 2 is (h, dh/du, dh/dv, laplacian). */
async function raw({ s }, name, map, size, anim) {
  const base = s.uniforms(), all = new Float32Array(size * size * 4);
  if (anim) base.set(anim, OFFSETS.anim);      // phase, seed, time and frequency of the caller's own, not of the moment
  for await (const { row, data } of s.backend.bake(s.live.program, size, (at) => { const u = base.slice(); u.set([map, at, size, 0], OFFSETS.bake); return u; })) all.set(data, row * size * 4);
  await send(`/file/${name}`, all);
  const at = (k, n) => [...base.slice(OFFSETS[k], OFFSETS[k] + n)];
  return { name, map, size, height: s.live.height, view: s.live.view, anim: at("anim", 4), scale: base[OFFSETS.shape + 2], domain: at("domain", 4), extras: Object.fromEntries(s.live.linked.extras.map((n) => [n, s.state.extras[n]])) };
}

const MODES = {
  /** Whether this browser's WebGPU can do the work: some adapters are offered and then die at their first drawing or readback. */
  async probe() {
    let step = "opening the page", shows = true;
    try {
      const st = await open("preset=plate", 300, 300), { backend } = st.s;
      if (backend.name !== "WebGPU") return { adapter: false, why: st.$("backend").textContent };
      for (const key of ["plate", "terrain", "silk"]) {
        step = `compiling ${key}`;
        await show(st, key);
        step = `drawing ${key}`;
        backend.draw(st.s.live.program, st.s.uniforms());
        await backend.finish();
        if (backend.gone) break;
        step = `reading the picture of ${key}`;
        const seen = await look(st);
        if (seen.deviation < 1) return { adapter: false, why: `${key} is drawn blank` };
        shows &&= seen.shown > 1;
        if (backend.gone) break;
        step = `exporting ${key}`;
        await st.s.makeMap("normal", "png", 256);
      }
      return { adapter: st.s.backend === backend && !backend.gone, shows, why: `lost while ${step}: ${st.$("backend").textContent}` };
    } catch (e) { return { adapter: false, why: `failed while ${step}: ${e.message}` }; }
  },

  /** A machine that needs over a second for each picture still sees it move, and is given fewer pixels. */
  async slow() {
    const st = await open("preset=plate", 300, 300), { backend } = st.s, draw = backend.draw, width = await until("the canvas to be sized", () => /still/.test(st.$("rate").textContent) && st.s.canvas.width), orbit = st.s.cam.orbit;
    backend.draw = function (...a) { draw.apply(this, a); for (const end = performance.now() + 1050; performance.now() < end;); };
    st.s.state.animate = true;
    const rate = await until("the frame rate", () => /fps/.test(st.$("rate").textContent) && st.$("rate").textContent);
    await until("fewer pixels", () => st.s.canvas.width < width);
    st.s.state.animate = false;
    delete backend.draw;
    return { rate, moved: st.s.cam.orbit !== orbit, width, then: st.s.canvas.width };
  },

  /** What is typed is still there after a reload, whether or not it compiles, and goes when the preset is restored. */
  async reload() {
    const out = {};
    let st = await open("preset=own", 700, 520);
    const own = st.$("source").value, half = own.replace("0.34 *", "0.34 * (");
    type(st, own.replace("0.34 *", "0.5 *"));
    await st.s.idle();
    change(st, st.$("preset"), "plate"); await st.s.idle();
    const plate = st.$("source").value;
    type(st, `-- mine\n${plate}`);
    await st.s.idle();
    out.address = st.win.location.search;
    out.stored = Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith("strataweave:")).map(([k, v]) => [k, v.includes("0.5 * ripple") ? "own" : v === `-- mine\n${plate}` ? "plate" : "?"]));
    const again = async () => {
      const { win, f } = st;
      await new Promise((r) => { f.onload = r; win.location.reload(); });
      const $ = (id) => f.contentDocument.getElementById(id);
      f.contentWindow.console.error = (...a) => errors.push(a.map(String).join(" "));
      await until("the page after a reload", () => f.contentWindow.studio?.live);
      f.contentWindow.studio.state.animate = false;      // as in open(): without a GPU, everything else would wait behind the frames
      await until("the source to be compiled", () => /Compiled|error/.test($("status").textContent));
      await sleep(300);
      await f.contentWindow.studio.idle();
      st = { f, win: f.contentWindow, $, s: f.contentWindow.studio };
    };
    await again();
    out.back = { preset: st.$("preset").value, kept: st.$("source").value === `-- mine\n${plate}`, status: st.$("status").textContent, address: st.win.location.search };
    change(st, st.$("preset"), "own"); await st.s.idle();
    out.other = st.$("source").value.includes("0.5 * ripple");
    type(st, half);
    await st.s.idle();
    await again();
    out.broken = { kept: st.$("source").value === half, stale: !st.$("stale").hidden, status: st.$("status").textContent, height: st.s.live.height, deviation: (await look(st)).deviation };
    st.$("reset").click(); await st.s.idle();
    await again();
    const mine = () => Object.keys(st.win.localStorage).filter((k) => k.startsWith("strataweave:source:") && !k.endsWith(":plate"));
    out.restored = [st.$("source").value === own, st.$("stale").hidden, mine()];
    // more sliders than fit in three vec4s, the last of them still wired up
    const names = Array.from({ length: 30 }, (_, i) => `k${i}`);
    type(st, `h(u, v, ${names.join(", ")}) = 0.02 * (${names.map((n, i) => `${n} * sin(${i + 1}.0 * u)`).join(" + ")})`);
    await st.s.idle();
    // every slider at a place of its own, so that one wired to another's parameter shows in the heights
    const at = names.map((n, i) => { const el = st.$(`s-x-${n}`); change(st, el, String(0.5 + 0.25 * i), "input"); return Number(el.value); });
    out.many = { count: st.f.contentDocument.querySelectorAll("#extras input[type=range]").length, error: st.$("status").classList.contains("error"), at, raw: await raw(st, "many", 2, 64) };
    // a browser that refuses storage still edits
    Object.defineProperty(st.win, "localStorage", { get() { throw new Error("not allowed"); } });
    type(st, own.replace("0.34 *", "0.6 *"));
    await st.s.idle();
    change(st, st.$("preset"), "silk"); await st.s.idle();
    change(st, st.$("preset"), "own"); await st.s.idle();
    out.refused = [st.$("source").value.includes("0.6 * ripple"), /^Compiled/.test(st.$("status").textContent)];
    localStorage.clear();
    return out;
  },

  /** Keys pressed while the page starts, when it cannot start, and while it draws the preset behind a half-finished edit: none may cost stored work. */
  async startup() {
    const key = (k) => `strataweave:source:${k}`, stored = () => Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith("strataweave:")).map(([k, v]) => [k.slice(19), v]).sort());
    const stock = (await open("preset=own", 700, 520)).$("source").value, silk = "-- my silk\nh(u, v) = 0.2 * sin(u)", whole = stock.replace("0.34 *", "0.5 *"), half = stock.replace("0.34 *", "0.34 * (");
    const locks = ($) => [$("source").readOnly, ...["preset", "reset", "view", "height"].map((id) => $(id).matches(":disabled")), ...[...$("view").querySelectorAll("input")].map((i) => i.matches(":disabled"))];
    const visit = async (own, { before = () => {}, during = () => {}, done }) => {
      localStorage.clear();
      localStorage.setItem(key("silk"), silk);
      localStorage.setItem(key("own"), own);
      const seeds = stored(), f = Object.assign(document.createElement("iframe"), { width: 700, height: 520, src: `/viewer/?backend=${job.backend}&preset=own` });
      document.body.replaceChildren(f);
      before(f.contentWindow);
      const $ = (id) => f.contentDocument.getElementById(id);
      let presses = 0, taken = false, first;
      const press = () => {                                    // as a person would: what is read-only or disabled does not take it
        const area = $("source");
        if (taken || !area || !f.contentWindow.studio) return;
        presses++;
        first ??= locks($);
        during($);
        area.focus();
        const was = area.value;
        f.contentDocument.execCommand("insertText", false, "x");
        taken = area.value !== was;                            // one is enough, and more would put off the compiling for ever
      };
      await until("the page to start or give up", () => { press(); return done(f.contentWindow, $); });
      const s = f.contentWindow.studio;
      s.state.animate = false;
      if (!s.live) press();
      if (s.live) await s.idle();
      // a key that gets in once the page is ready adds its letter, and that is all it may do
      const text = $("source").value, intact = taken ? [...text].some((c, i) => c === "x" && text.slice(0, i) + text.slice(i + 1) === own) : text === own;
      const got = { presses: presses > 0, first, taken, stored: JSON.stringify(stored()) === JSON.stringify({ ...seeds, own: text }), text: intact, preset: $("preset").value, locked: locks($), stale: !$("stale").hidden, height: s.live?.height ?? null };
      if (s.live) {                                            // and then it is an editor again
        $("source").focus();
        $("source").setSelectionRange(0, 0);
        f.contentDocument.execCommand("insertText", false, "-- typed\n");
        got.after = localStorage.getItem(key("own")) === `-- typed\n${text}` && localStorage.getItem(key("silk")) === silk;
        $("reset").click();
        await s.idle();
        got.reset = $("source").value === stock && localStorage.getItem(key("own")) === null && !s.live.linked.stock;
      }
      return got;
    };
    const live = (win) => win.studio?.live, out = {};
    out.starting = await visit(whole, { done: live, before: (win) => {
      const { GPU } = win, ask = GPU?.prototype.requestAdapter;      // a GPU that takes its time
      if (ask) GPU.prototype.requestAdapter = async function (...a) { await sleep(300); return ask.apply(this, a); };
    } });
    out.none = await visit(whole, { done: (_, $) => $("backend")?.textContent === "Not running", before: (win) => {
      Object.defineProperty(win.Navigator.prototype, "gpu", { value: undefined, configurable: true });
      win.HTMLCanvasElement.prototype.getContext = () => null;
    } });
    let settled = 0;
    out.recovering = await visit(half, { done: (win, $) => live(win) && /error/.test($("status").textContent) && ++settled > 5, during: ($) => {
      if ($("source").value === half) return;
      if (!$("preset").disabled) { $("preset").value = "plate"; $("preset").dispatchEvent(new ($("preset").ownerDocument.defaultView.Event)("change", { bubbles: true })); }
    } });
    // a script that asks for a preset before the built-in source is there
    localStorage.clear();
    for (const k of ["silk", "own"]) localStorage.setItem(key(k), silk);
    const f = Object.assign(document.createElement("iframe"), { width: 700, height: 520, src: `/viewer/?backend=${job.backend}&preset=own` });
    document.body.replaceChildren(f);
    const win = f.contentWindow, get = win.fetch, $ = (id) => f.contentDocument.getElementById(id), seeds = stored();
    win.fetch = async (...a) => { await sleep(300); return get.apply(win, a); };
    const s = await until("the studio", () => win.studio);
    let refused = null;
    try { s.openPreset("plate")?.catch((e) => { refused = e.message; }); } catch (e) { refused = e.message; }
    const early = { empty: $("source").value === "", first: locks($) };
    await s.idle();
    s.state.animate = false;
    early.then = [$("preset").value, $("source").value.includes("plate_height"), s.live.height];
    await s.openPreset("silk"); await s.idle();
    early.kept = $("source").value === silk && JSON.stringify(stored()) === JSON.stringify(seeds);
    early.unknown = [];
    const was = JSON.stringify([s.state, win.location.search, $("source").value]);
    for (const k of ["nonesuch", "toString"]) try { await s.openPreset(k); } catch (e) { early.unknown.push(e.message); }
    early.unchanged = JSON.stringify([s.state, win.location.search, $("source").value]) === was;
    out.early = { ...early, refused };
    localStorage.clear();
    return out;
  },

  /** Two tabs on one preset: neither replaces what the other stored without the reader's word. */
  async tabs() {
    localStorage.clear();
    const a = await open("preset=own", 500, 520), b = await open("preset=own", 500, 520, true), stock = a.$("source").value, out = {};
    const text = (n) => `-- ${n}\n${stock}`, kept = (k = "own") => localStorage.getItem(`strataweave:source:${k}`), told = (st) => !!st.$("elsewhere") && !st.$("elsewhere").hidden;
    const now = () => ({ told: [told(a), told(b)], a: a.$("source").value.split("\n")[0], b: b.$("source").value.split("\n")[0], kept: kept()?.split("\n")[0] ?? null });
    const settle = async () => { await sleep(200); await a.s.idle(); await b.s.idle(); return now(); };      // a storage event takes a moment
    await show(b, "plate"); await show(b, "own");           // seen here, never edited
    type(a, text("a1")); out.other = await settle();
    type(b, text("b1")); out.typed = await settle();
    b.$("reset").click(); out.reset = await settle();
    type(b, text("b2")); await show(b, "plate"); out.away = await settle();
    await show(b, "own"); out.back = await settle();
    if (!b.$("keep-mine")) return out;
    b.$("keep-mine").click(); out.mine = await settle();
    a.$("use-other").click(); out.theirs = await settle();
    type(a, text("a2")); type(a, text("b2")); out.same = await settle();       // changed and changed back
    a.$("reset").click(); out.removed = await settle();
    b.$("use-other").click(); out.agreed = await settle();
    out.stock = b.$("source").value === stock;
    await show(a, "plate");
    const plate = `-- a\n${a.$("source").value}`;
    type(a, plate); await settle();
    await show(b, "plate"); out.plate = [told(b), b.$("source").value === plate, kept("plate") === plate];
    localStorage.clear();
    return out;
  },

  /** Every preset compiles, draws something, and gives its numbers. */
  async views() {
    const st = await open("preset=silk", 700, 520), out = { backend: st.s.backend.name, gpu: st.$("backend").title, views: {}, raw: [] };
    for (const key of Object.keys(PRESETS)) {
      await show(st, key);
      const { pixels, ...seen } = await look(st);
      out.views[key] = { ...seen, status: st.$("status").textContent, bad: st.$("status").classList.contains("error"), stale: !st.$("stale").hidden, warnings: st.$("diagnostics").textContent };
      if (key !== "file" && key !== "sky") for (const map of [1, 2]) out.raw.push({ preset: key, ...await raw(st, `${key}-${map}`, map, 32) });
    }
    // the frame rate is shown while something moves, and only then
    st.s.state.animate = true;
    out.rate = [await until("the frame rate", () => /fps/.test(st.$("rate").textContent) && st.$("rate").textContent)];
    st.s.state.animate = false;
    out.rate.push(await until("the picture to rest", () => /still/.test(st.$("rate").textContent) && st.$("rate").textContent));
    // every function of the file, compiled as the page hands it out
    await show(st, "file");
    const code = st.s.live.fabric.emitTargets();
    if (job.backend === "webgpu") {
      const m = st.s.backend.device.createShaderModule({ code: code.webgpu_wgsl });
      out.module = (await m.getCompilationInfo()).messages.filter((x) => x.type === "error").map((x) => x.message);
    } else {
      const { gl } = st.s.backend, s = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(s, `${code.webgl2_glsl}\nout vec4 c;\nvoid main() { c = vec4(sel_plate_du(1.0, 2.0, 3.0)); }`);
      gl.compileShader(s);
      out.module = gl.getShaderParameter(s, gl.COMPILE_STATUS) ? [] : [gl.getShaderInfoLog(s)];
    }
    return out;
  },

  /** Every function of the file, with the page's sine and cosine. job.calls: { name: { domain: [a0, b0, width, height], rest: [the other arguments] } } */
  async functions() {
    const st = await open("preset=file", 300, 300), { backend } = st.s, { fabric } = st.s.live, calls = JSON.parse(job.calls), n = 64, names = [...fabric.fns.keys()], out = { backend: backend.name, names };
    const sel = TRIG + fabric.emitTargets().webgpu_wgsl.replace(/\b(sin|cos)\(/g, "sel_$1("), blocks = UNIFORM_FLOATS / 4;
    const args = (f) => ["a", "b", ...calls[f].rest.map((_, i) => `U.v[${2 + (i >> 2)}].${"xyzw"[i & 3]}`)].slice(0, fabric.fns.get(f).params.length).join(", ");
    const body = `${sel}
fn bake(texel: vec2f) -> vec4f {
  let a: f32 = U.v[1].x + U.v[1].z * texel.x / ${n}.0;
  let b: f32 = U.v[1].y + U.v[1].w * texel.y / ${n}.0;
${names.map((f, i) => `  if (U.v[0].x < ${i}.5) { return vec4f(sel_${f}(${args(f)}), a, b, 1.0); }`).join("\n")}
  return vec4f(0.0);
}`;
    const head = `#version 300 es\nprecision highp float;\nprecision highp int;\nlayout(std140) uniform Uniforms { vec4 v[${blocks}]; } U;\n`, flat = `${head}void main() { gl_Position = vec4(vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2)) * 2.0 - 1.0, 1.0, 1.0); }`;
    const plain = [flat, `${head}out vec4 color;\nvoid main() { color = U.v[0]; }`];
    const program = await backend.build({
      wgsl: `struct Uniforms { v: array<vec4f, ${blocks}> };\n@group(0) @binding(0) var<uniform> U: Uniforms;\n${body}
@vertex fn vs_flat(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 1.0, 1.0); }
@vertex fn vs_mesh(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32(i)); }
@fragment fn fs_mesh() -> @location(0) vec4f { return U.v[0]; }
@fragment fn fs_sky() -> @location(0) vec4f { return U.v[0]; }
@fragment fn fs_bake(@builtin(position) at: vec4f) -> @location(0) vec4f { return bake(floor(at.xy)); }`,
      glsl: { mesh: plain, sky: plain, bake: [flat, `${head}${toGLSL(body)}\nout vec4 color;\nvoid main() { color = bake(floor(gl_FragCoord.xy)); }`] },
    });
    for (const [i, f] of names.entries()) {
      const u = new Float32Array(UNIFORM_FLOATS);
      u[0] = i;
      u.set(calls[f].domain, 4);
      u.set(calls[f].rest, 8);
      for await (const { data } of backend.bake(program, n, () => u)) await send(`/file/${f}`, data);
    }
    return out;
  },

  /** What every view's own shader computes, at one moment that is the same on every run. */
  async raws() {
    const st = await open("preset=silk", 300, 300), out = { backend: st.s.backend.name, raw: [] };
    for (const key of Object.keys(PRESETS)) if (key !== "file" && key !== "sky") {
      await show(st, key);
      for (const map of [1, 2]) out.raw.push({ preset: key, ...await raw(st, `${key}-${map}`, map, 128, [7.266, 42, 12.5, 1]) });
    }
    return out;
  },

  /** Maps above the smallest size. job.sizes: [[preset, size], ...] */
  async sizes() {
    const st = await open("preset=concrete", 700, 520);
    for (const [key, size] of JSON.parse(job.sizes)) {
      await show(st, key);
      if (key === "strata") change(st, st.$("biome"), "desert");
      for (const [map, format] of [["albedo", "png"], ["normal", "png"], ["normal", "exr"], ["height", "png"], ["height", "exr"]]) await send(`/file/${key}-${size}-${map}.${format}`, await st.s.makeMap(map, format, size));
    }
    return {};
  },

  async exports() {
    const st = await open("preset=strata", 700, 520), out = { files: [], said: {} };
    const save = async (name, map, format, size) => { const blob = await st.s.makeMap(map, format, size); await send(`/file/${name}`, blob); out.files.push(name); };
    for (const [key, biome, seed] of [["strata", "desert", 42], ["concrete", null, 11], ["block", null, 42], ["corrugated", null, 42], ["plate", null, 42], ["glass", null, 42]]) {
      await show(st, key);
      if (biome) change(st, st.$("biome"), biome);
      change(st, st.$("seed"), String(seed), "input");
      for (const map of ["albedo", "height", "normal"]) for (const format of ["png", "exr"]) await save(`${key}-${map}.${format}`, map, format, 256);
    }
    // files that must say how to make them again: the reader's own surface with every number moved, and terrain
    await show(st, "own");
    st.s.editor.text = `-- ∂h/∂u, naïve\n${st.s.editor.text}`;
    st.s.recompile(); await st.s.idle();
    for (const [id, v] of [["seed", "1234"], ["s-phase", "1.3"], ["s-frequency", "2.5"], ["s-normal", "1.7"], ["s-x-k", "4.35"]]) change(st, st.$(id), v, "input");
    for (const map of ["height", "normal"]) for (const format of ["png", "exr"]) await save(`own-${map}.${format}`, map, format, 256);
    await show(st, "terrain");
    for (const map of ["height", "normal"]) await save(`terrain-${map}.exr`, map, "exr", 256);
    for (const map of ["height", "normal"]) await save(`terrain-${map}.png`, map, "png", 256);
    await show(st, "sky");
    for (const format of ["png", "exr"]) await save(`sky-albedo.${format}`, "albedo", format, 256);
    for (const [id, v] of [["s-phase", "0"], ["s-frequency", "1"], ["s-normal", "1"]]) change(st, st.$(id), v, "input");      // these stay when the preset changes
    await show(st, "concrete");
    await save("tall.png", "height", "png", 512);          // more than one strip
    await save("tall.exr", "height", "exr", 512);

    if (job.large) { await save("large.png", "normal", "png", 4096); await save("large.exr", "height", "exr", 4096); }

    // the button: names, files and what it says
    const saved = [], make = st.win.HTMLAnchorElement.prototype.click;
    st.win.HTMLAnchorElement.prototype.click = function () { saved.push(this.download); };
    change(st, st.$("size"), "256");
    const press = async () => { st.$("export").click(); await until("the export", () => !st.$("export").disabled); return st.$("exported").textContent; };
    out.said.tiles = await press();
    await show(st, "silk");
    out.said.seam = await press();
    await show(st, "terrain");
    out.said.terrain = await press();
    for (const [key, name, text] of [["own", "whole", "h(u, v) = sin(2.0 * u) * cos(v)"], ["own", "kink", "h(u, v) = u * (6.283185307179586 - u)"],
      ["concrete", "tone", "concrete_height(u, v) = 0.1 * sin(u)\nconcrete_tone(u, v) = 0.5 + 0.4 * cos(0.5 * u)"]]) {
      await show(st, key);
      st.s.editor.text = text;
      st.s.recompile(); await st.s.idle();
      out.said[name] = await press();
    }
    await show(st, "own");
    st.s.editor.text = "h(u, v) = 1.0 / sin(0.0 * u)";       // a division by zero the compiler can see
    st.s.recompile(); await st.s.idle();
    out.said.stale = await press();
    st.s.editor.text = "h(u, v) = 1.0 / (sin(u) * sin(u))";  // one only the numbers show
    st.s.recompile(); await st.s.idle();
    out.said.infinite = await press();
    st.f.contentDocument.querySelectorAll("#maps input").forEach((i) => { i.checked = false; });
    out.said.none = await press();
    st.win.HTMLAnchorElement.prototype.click = make;
    return { ...out, saved };
  },

  async editing() {
    const st = await open("preset=own", 1200, 800), { $, s, win, f } = st, area = $("source"), out = { steps: {} };
    const now = () => ({ status: $("status").textContent, error: $("status").classList.contains("error"), stale: !$("stale").hidden, list: $("diagnostics").innerText.trim(), invalid: area.getAttribute("aria-invalid"), code: s.live.linked.wgsl.length, height: s.live.height });
    const type = (text) => { area.value = text; area.dispatchEvent(new win.Event("input", { bubbles: true })); };
    out.steps.start = now();
    const first = (await look(st)).pixels, source = area.value;
    type(source.replace("0.34 *", "0.9 *"));
    out.steps.typing = now();
    await s.idle();
    out.steps.edited = now();
    out.changed = (await look(st)).pixels.filter((v, i) => Math.abs(v - first[i]) > 4).length;
    // an edit keeps the camera
    s.canvas.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    const held = [s.cam.orbit, s.cam.tilt, s.cam.dist].join();
    type(source.replace("0.34 *", "0.8 *"));
    await s.idle();
    out.camera = [s.cam.orbit, s.cam.tilt, s.cam.dist].join() === held;
    // code the driver refuses
    const live = s.live.program, build = s.backend.build;
    s.backend.build = ({ wgsl, glsl }) => build.call(s.backend, { wgsl: `${wgsl}\nnonsense`, glsl: { ...glsl, mesh: [glsl.mesh[0], `${glsl.mesh[1]}\nnonsense`] } });
    type(source.replace("0.34 *", "0.7 *"));
    await s.idle();
    out.steps.refused = now();
    out.keptRefused = s.live.program === live && (await look(st)).deviation > 1;
    s.backend.build = build;
    s.recompile();
    await s.idle();
    out.steps.accepted = now();
    const good = s.live.program;
    type("h(u, v) = 0.3 * sin(u");
    await s.idle();
    out.steps.broken = now();
    out.kept = s.live.program === good && (await look(st)).deviation > 1;
    $("diagnostics").querySelector("button").click();
    out.reveal = [f.contentDocument.activeElement === area, area.selectionStart];
    // many edits at once: only the last counts
    for (let i = 1; i <= 12; i++) { type(`h(u, v) = 0.0${i % 10}1 * sin(${i}.0 * u)`); await sleep(i % 3 ? 5 : 200); }
    await s.idle();
    out.steps.last = now();
    const env = { "@a": Math.PI / 24, "@b": 0, "@phase": 0, "@seed": 0, "@time": 0 };
    out.lastValue = s.live.linked.evaluate(env, 1)[0][0];
    type("");
    await s.idle();
    out.steps.empty = now();
    $("reset").click();
    await s.idle();
    out.steps.reset = now();
    out.restored = area.value === source;
    // an edited buffer survives a visit to another preset
    type(source.replace("0.34 *", "0.5 *"));
    await s.idle();
    change(st, $("preset"), "plate"); await s.idle();
    out.steps.plate = now();
    change(st, $("preset"), "own"); await s.idle();
    out.remembered = area.value.includes("0.5 * ripple");

    // a parameter of the user's own gets a slider that changes the picture
    const own = f.contentDocument.querySelector("#extras input[type=range]"), before = (await look(st)).pixels;
    out.extra = own?.getAttribute("aria-label");
    change(st, own, "5", "input");
    out.extraMoved = (await look(st)).pixels.some((v, i) => Math.abs(v - before[i]) > 8);

    // every slider and menu does something in the view it belongs to
    out.dead = [];
    const wiggle = async (preset, ids) => {
      change(st, $("preset"), preset); await s.idle();
      for (const [id, value] of ids) {
        const el = $(id), was = el.value, a = (await look(st)).pixels;
        change(st, el, value, el.type === "range" || el.type === "number" ? "input" : "change");
        if (!(await look(st)).pixels.some((v, i) => Math.abs(v - a[i]) > 3)) out.dead.push(`${preset}:${id}`);
        change(st, el, was, el.type === "range" || el.type === "number" ? "input" : "change");
      }
    };
    await wiggle("silk", [["s-film", "0"], ["s-phase", "2"], ["s-frequency", "2"], ["s-tiling", "3"], ["s-normal", "3"], ["s-relief", "0"], ["s-azimuth", "20"], ["s-elevation", "10"], ["s-intensity", "0"], ["s-orbit", "120"], ["s-tilt", "80"], ["s-distance", "90"], ["biome", "volcanic"], ["shape", "2"], ["seed", "7"]]);
    await wiggle("concrete", [["material", "plate"], ["shape", "1"]]);
    await wiggle("terrain", [["seed", "9"], ["biome", "martian"], ["s-azimuth", "250"], ["s-orbit", "200"], ["s-tilt", "50"], ["s-normal", "3"]]);

    // keyboard: the canvas orbits and zooms, the divider moves
    change(st, $("preset"), "silk"); await s.idle();
    const key = (el, k) => { const e = new win.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented; };
    const cam = () => [s.cam.orbit, s.cam.tilt, s.cam.dist], c0 = cam();
    out.keys = ["ArrowRight", "ArrowUp", "+"].map((k) => { const a = cam(), took = key(s.canvas, k); return took && cam().some((v, i) => v !== a[i]); });
    key(s.canvas, "Home");
    out.keys.push(cam().every((v, i) => Math.abs(v - c0[i]) < 1e-9), !key(s.canvas, "Tab"));
    const w0 = f.contentDocument.querySelector(".source").offsetWidth;
    key($("split"), "ArrowRight");
    out.keys.push(f.contentDocument.querySelector(".source").offsetWidth > w0 && $("split").getAttribute("aria-valuenow") === "42");

    // names, roles and text that assistive software reads
    out.unnamed = [...f.contentDocument.querySelectorAll("input, select, textarea, button, canvas, [role=separator]")].filter((e) => !(e.getAttribute("aria-label") || e.labels?.length || e.textContent.trim())).map((e) => e.outerHTML.slice(0, 80));
    out.valueText = [...f.contentDocument.querySelectorAll("input[type=range]")].filter((e) => !e.getAttribute("aria-valuetext")).length;
    out.live = [$("status").getAttribute("role"), $("exported").getAttribute("role")];
    out.unreachable = [...f.contentDocument.querySelectorAll("input, select, textarea, button, canvas, #split")].filter((e) => e.tabIndex < 0).length;

    // narrow: nothing wider than the window
    f.width = 375;
    await sleep(100);
    out.overflow = f.contentDocument.documentElement.scrollWidth - 375;
    f.width = 1200;

    out.resources = win.performance.getEntriesByType("resource").map((r) => r.name).filter((n) => !n.startsWith(location.origin) && !n.startsWith("blob:"));
    return out;
  },

  /** WebGPU missing, then lost while running: WebGL2 takes over. */
  async fallback() {
    const f = document.createElement("iframe");
    f.width = 700; f.height = 520;
    f.src = `/viewer/?preset=plate${job.missing ? "" : "&x=1"}`;
    document.body.replaceChildren(f);
    if (job.missing) Object.defineProperty(f.contentWindow.Navigator.prototype, "gpu", { value: undefined, configurable: true });
    await new Promise((r) => { f.onload = r; });
    const $ = (id) => f.contentDocument.getElementById(id), win = f.contentWindow;
    await until("the studio", () => win.studio?.live);
    const first = $("backend").textContent;
    if (first === "WebGPU") {
      // Chrome reports destroy() as deliberate, so stand in for the callback a real loss makes
      const b = win.studio.backend, lost = b.onLost;
      if (job.broken) {
        type({ $, win }, job.compiled); await win.studio.idle();
        if (job.view) { win.studio.setView(job.view); }
        type({ $, win }, job.broken); await win.studio.idle();
      }
      b.gone = true;
      lost("test loss");
      await until("the fallback", () => win.studio.live && win.studio.backend !== b, 20000);
      if (job.broken) await until("the errors of the edit", () => /error/.test($("status").textContent));
      await win.studio.idle();
    }
    win.studio.state.animate = false;
    return { first, text: $("source").value, kept: localStorage.getItem("strataweave:source:plate"), stale: !$("stale").hidden, height: win.studio.live.height, source: win.studio.live.fabric.source, then: $("backend").textContent, status: $("status").textContent, bad: $("status").classList.contains("error"), deviation: (await look({ s: win.studio })).deviation };
  },

  /** Frames shown over three seconds with the camera or the surface moving, and the time to draw one. */
  async fps() {
    const st = await open("preset=silk", 1440, 900), rates = [];
    for (const preset of job.presets ?? ["silk", "caustics", "concrete", "plate", "glass", "terrain", "sky"]) {
      await show(st, preset);
      st.s.state.animate = true;
      await sleep(500);
      const gaps = [];
      let last = await new Promise((r) => st.win.requestAnimationFrame(r));
      const start = last;
      while (last - start < 3000) { const t = await new Promise((r) => st.win.requestAnimationFrame(r)); gaps.push(t - last); last = t; }
      const size = `${st.s.canvas.width} x ${st.s.canvas.height}`;
      gaps.sort((a, b) => a - b);
      st.s.state.animate = false;
      rates.push({ preset, size, fps: 1000 * gaps.length / (last - start), slow: gaps[Math.floor(0.99 * gaps.length)], ms: await st.s.benchmark(60, 1920, 1080) });
    }
    return { backend: st.s.backend.name, gpu: st.$("backend").title, rates };
  },
};

try {
  const answer = await MODES[job.mode]();
  await send("/answer", JSON.stringify({ ...answer, errors }));
} catch (e) { await send("/answer", JSON.stringify({ error: `${e.stack ?? e}\n${errors.join("\n")}` })); }
