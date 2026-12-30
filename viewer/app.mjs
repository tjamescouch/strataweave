// The studio: compiles the buffer as it is typed, keeps the last good pipeline on screen, and drives the controls, camera and exports.
import { Fabric } from "./compiler.mjs";
import { Editor } from "./editor.mjs";
import { encodeEXR, encodePNG, finite, srgbToLinear } from "./export.mjs";
import { heightChoices, link, TERRAIN_SPAN } from "./link.mjs";
import { BIOMES, SURFACES } from "./palettes.mjs";
import { extraRange, PRESETS, presetText } from "./presets.mjs";
import { OFFSETS, UNIFORM_FLOATS } from "./shaders.mjs";
import { WebGLBackend } from "./webgl.mjs";
import { WebGPUBackend } from "./webgpu.mjs";

const $ = (id) => document.getElementById(id), TAU = 2 * Math.PI, RAD = Math.PI / 180, GRID = 448;
const query = new URLSearchParams(location.search);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ---- state
const S = { preset: "silk", view: "silk", height: null, biome: "arctic", material: "biome", shape: 0, seed: 42, extras: {}, animate: !matchMedia("(prefers-reduced-motion: reduce)").matches };
const VIEW = {
  silk: { camera: [28, 42, 4.2, -0.1], relief: 0.8 },
  caustics: { camera: [16, 52, 4.2, -0.13], relief: 0.7 },
  weave: { camera: [24, 50, 4.3, -0.13], relief: 1 },
  terrain: { camera: [32, 15, 1750, 60], relief: 1 },
};
const deg = (v) => `${Math.round(v)} degrees`, plain = (d) => (v) => v.toFixed(d);
const SLIDERS = {
  film: ["Thin-film strength", 0, 1, 0.01, 0.8, (v) => `${Math.round(v * 100)} percent`],
  phase: ["Phase", 0, 6.28, 0.01, 0, (v) => `${v.toFixed(2)} radians`],
  frequency: ["Frequency", 0.25, 4, 0.25, 1, (v) => `${v} times`],
  tiling: ["Tiling", 1, 8, 1, 1, (v) => `${v} by ${v}`],
  normal: ["Normal scale", 0, 4, 0.05, 1, (v) => `${v.toFixed(2)} times`],
  relief: ["Relief", 0, 2, 0.05, 1, (v) => `${v.toFixed(2)} times`],
  azimuth: ["Sun azimuth", 0, 360, 1, 215, deg],
  elevation: ["Sun elevation", 2, 90, 1, 48, deg],
  intensity: ["Sun strength", 0, 6, 0.1, 3, plain(1)],
  orbit: ["Orbit", 0, 360, 1, 28, deg],
  tilt: ["Tilt", -88, 88, 1, 42, deg],
  distance: ["Distance", 0, 100, 1, 50, (v) => `${Math.round(v)} percent`],
};
const sliders = {};
let backend, canvas = $("canvas"), stock, live = null, buffers = new Map(), dirty = true, clock = 0, pixels = 1, exporting = false;
let homeNext = false;      // the camera moves to its new place when the new view is drawn, not while the old one still is

function slider(host, key, [label, min, max, step, value, say], onInput) {
  const id = `s-${key}`, input = Object.assign(document.createElement("input"), { type: "range", id, min, max, step, value }), out = Object.assign(document.createElement("output"), { htmlFor: id });
  const name = Object.assign(document.createElement("label"), { htmlFor: id, textContent: label });
  host.className = "slider";
  host.replaceChildren(name, out, input);
  const show = () => { const v = Number(input.value), text = say(v); input.setAttribute("aria-valuetext", text); out.textContent = text.replace(" degrees", "°").replace(" percent", "%").replace(" radians", "").replace(" times", "×").replace(" by ", " × "); };
  input.setAttribute("aria-label", label);
  input.addEventListener("input", () => { show(); onInput(Number(input.value)); dirty = true; });
  show();
  return { get value() { return Number(input.value); }, set value(v) { input.value = v; show(); dirty = true; }, input };
}

// ---- camera: orbit and tilt in degrees, distance in scene units, and how high it looks
const cam = { orbit: 28, tilt: 42, dist: 3.6, y: 0 };
const span = () => live?.view === "terrain" ? [260, 5200] : [1.6, 9];
function showCamera() {
  const [a, b] = span();
  cam.orbit = ((cam.orbit % 360) + 360) % 360;
  cam.tilt = clamp(cam.tilt, live?.view === "terrain" ? 1 : -88, 88);
  cam.dist = clamp(cam.dist, a, b);
  sliders.orbit.value = cam.orbit;
  sliders.tilt.value = cam.tilt;
  sliders.distance.value = 100 * Math.log(cam.dist / a) / Math.log(b / a);
  dirty = true;
}
function resetCamera() {
  const p = PRESETS[S.preset];
  [cam.orbit, cam.tilt, cam.dist, cam.y] = (p.view === S.view && p.set.camera) || VIEW[S.view].camera;
  if (S.shape === 1 && S.view !== "terrain") [cam.tilt, cam.dist, cam.y] = [16, 5.4, 0];
  showCamera();
}

// ---- uniforms
const isBuilding = () => live.view === "weave" && S.material !== "biome";
const normalScale = () => sliders.normal.value * { silk: 0.52, caustics: 0.30, weave: isBuilding() ? 1 / 16 : 1, terrain: 1 }[live.view];
const drifts = () => live.view === "silk" || live.view === "caustics";
const phaseNow = () => (S.seed % 997) * 0.173 + sliders.phase.value + (drifts() ? 0.12 * clock : 0);
const extra = (n) => S.extras[n] ??= extraRange(n)[0];
const environment = () => ({ "@phase": phaseNow(), "@seed": S.seed, "@time": clock, ...Object.fromEntries(live.linked.extras.map((n) => [n, extra(n)])) });

// The range of the height, and typical sizes of its slope and laplacian, from a coarse float64 sampling.
let stats = null;
function measure() {
  const n = 40, a = new Float64Array(n * n), b = new Float64Array(n * n), f = sliders.frequency.value;
  for (let i = 0; i < n * n; i++) {
    const x = (i % n) / n, y = Math.floor(i / n) / n;
    [a[i], b[i]] = live.view === "terrain" ? [(x - 0.5) * TERRAIN_SPAN, (y - 0.5) * TERRAIN_SPAN] : [x * TAU * f, y * TAU * f];
  }
  const [h, hu, hv, lap] = live.linked.evaluate({ ...environment(), "@a": a, "@b": b }, n * n), at = (v, q) => v[Math.min(v.length - 1, Math.floor(q * v.length))];
  const sorted = (v) => v.filter(Number.isFinite).sort(), H = sorted(h), L = sorted(lap.map(Math.abs)), G = sorted(hu.map((x, i) => Math.hypot(x, hv[i])));
  if (!H.length) return;
  const next = [H[0], H.at(-1), at(L, 0.55), at(L, 0.98), at(G, 0.05), at(G, 0.98)];
  stats = { phase: phaseNow(), key: statsKey(), v: stats?.key === statsKey() ? stats.v.map((x, i) => x + 0.35 * (next[i] - x)) : next };
}
const statsKey = () => [live.linked.wgsl.length, live.height, S.seed, sliders.frequency.value, ...live.linked.extras.map(extra)].join();

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const l = Math.hypot(...a); return a.map((x) => x / l); };

function uniforms() {
  if (!stats || stats.key !== statsKey() || Math.abs(stats.phase - phaseNow()) > 0.04) measure();
  const u = new Float32Array(UNIFORM_FLOATS), put = (k, ...v) => u.set(v.flat(), OFFSETS[k]), terrain = live.view === "terrain", b = BIOMES[S.biome], m = SURFACES[S.material] ?? SURFACES.concrete;
  const [lo, hi, lap55, lap98, slow, fast] = stats?.v ?? [0, 1, 1, 1, 0, 1], ns = normalScale(), sea = live.linked.seaLevel ?? 0;
  const o = cam.orbit * RAD, t = cam.tilt * RAD, target = [0, cam.y, 0], eye = [Math.sin(o) * Math.cos(t) * cam.dist, cam.y + Math.sin(t) * cam.dist, Math.cos(o) * Math.cos(t) * cam.dist];
  if (terrain) {
    eye[1] = Math.sin(t) * cam.dist + 12;
    const ground = live.linked.evaluate({ ...environment(), "@a": eye[0], "@b": eye[2] }, 1)[0][0] * ns;
    eye[1] = Math.max(eye[1], sea * ns + 7, Number.isFinite(ground) ? ground + 12 : 0);
  }
  const f = unit(target.map((x, i) => x - eye[i])), r = unit(cross(f, [0, 1, 0])), up = cross(r, f), aspect = canvas.width / canvas.height;
  const tan = Math.tan((terrain ? 26 : 17) * RAD) * Math.max(1, 1.15 / aspect), [near, far] = terrain ? [2, 40000] : [0.05, 60];
  const [A, B] = backend.name === "WebGPU" ? [far / (near - far), near * far / (near - far)] : [(far + near) / (near - far), 2 * far * near / (near - far)];
  const view = [[...r, -dot(r, eye)], [...up, -dot(up, eye)], [...f.map((x) => -x), dot(f, eye)]], sx = 1 / (tan * aspect), sy = 1 / tan;
  for (let c = 0; c < 4; c++) u.set([sx * view[0][c], sy * view[1][c], A * view[2][c] + (c === 3 ? B : 0), -view[2][c]], c * 4);
  put("eye", eye, 0);
  put("camR", r.map((x) => x * tan * aspect), 0);
  put("camU", up.map((x) => x * tan), 0);
  put("camF", f, 0);
  const la = sliders.azimuth.value * RAD, le = sliders.elevation.value * RAD;
  put("light", Math.sin(la) * Math.cos(le), Math.sin(le), Math.cos(la) * Math.cos(le), sliders.intensity.value);
  put("anim", phaseNow(), S.seed, clock, terrain ? 1 : sliders.frequency.value);
  put("shape", S.shape, sliders.tiling.value, ns, sliders.relief.value);
  put("range", lo, 1 / Math.max(hi - lo, 1e-6), sliders.film.value, sea);
  put("field", 1 / (lap55 + 1e-6), slow, 1 / Math.max(fast - slow, 1e-6), 1 / Math.max(lap98, 1e-6));
  put("zenith", b.zenith, b.cloud);
  put("horizon", b.horizon, b.aurora);
  for (const k of ["sea", "low", "mid", "high", "peak"]) put(k, b[k], 0);
  put("dark", m.dark, m.rough[0]);
  put("lite", m.light, m.rough[1]);
  put("rust", m.rust ?? [0, 0, 0], m.rust ? 1 : 0);
  put("metal", m.metal, isBuilding() ? 1 : 0);
  put("grid", backend.grid, 2 / canvas.width, 2 / canvas.height);
  put("domain", terrain ? [-TERRAIN_SPAN / 2, -TERRAIN_SPAN / 2, TERRAIN_SPAN, TERRAIN_SPAN] : [0, 0, TAU, TAU]);
  live.linked.extras.forEach((n, i) => { u[OFFSETS.extras + i] = extra(n); });
  return u;
}

// ---- compiling
const status = (text, bad = false) => { $("status").textContent = text; $("status").classList.toggle("error", bad); };
let generation = 0, settled = 0, timer, queue = Promise.resolve(), programs = new Map();

/** text: what to compile when it is not what the editor holds. */
function schedule(delay = 180, text) {
  generation++;
  clearTimeout(timer);
  if (delay) status("Waiting for you to finish typing");
  timer = setTimeout(() => { const mine = generation; queue = queue.then(() => mine === generation && compile(mine, text ?? editor.text)); }, delay);
}

async function compile(mine, text) {
  let marks = [], fabric, linked;
  const stop = (text, more) => {
    marks.push(...more);
    editor.diagnose(marks);
    status(text, true);
    $("stale").hidden = !live;
  };
  const mark = (kind) => (e) => ({ kind, line: e.line, col: e.col, length: e.length, message: e.message });
  try {
    status("Compiling");
    fabric = new Fabric(text);
    marks = fabric.warnings.map(mark("warning"));
    if (!fabric.ok) return stop(`${fabric.errors.length} error${fabric.errors.length > 1 ? "s" : ""} in the source`, fabric.errors.map(mark("error")));
    chooseHeights(fabric);
    try { linked = link(fabric, stock, S.view, S.height); } catch (e) {
      if (e.name !== "SelError") throw e;
      return stop("This surface cannot be shown", [mark("error")(e)]);
    }
    marks.push(...linked.warnings.map(mark("warning")));
    let program = programs.get(linked.wgsl);
    if (!program) {
      const on = backend;
      try { program = await on.build(linked); } catch (e) {
        if (on.gone || on !== backend) return;               // the fallback compiles again
        if (mine === generation) stop("The GPU rejected this shader", [{ kind: "error", message: String(e.message ?? e) }]);
        return;
      }
      if (on !== backend) return;
      programs.set(linked.wgsl, program);
      if (programs.size > 24) programs.delete([...programs.keys()].find((k) => k !== live?.linked.wgsl && k !== linked.wgsl));
    }
    if (mine !== generation) return;
    live = { program, linked, fabric, view: S.view, height: linked.height };
    stats = null;
    if (homeNext) { sliders.relief.value = VIEW[S.view].relief; resetCamera(); homeNext = false; }
    showExtras();
    showCode();
    editor.diagnose(marks);
    $("stale").hidden = true;
    status(`Compiled ${linked.height}${linked.stock ? " (built in)" : ""} and its exact derivatives: ${linked.operations} operations`);
    dirty = true;
  } catch (e) {
    console.error(e);
    stop("The studio failed to compile this", [{ kind: "error", message: String(e.message ?? e) }]);
  } finally { if (mine === generation) settled = mine; }
}

function chooseHeights(fabric) {
  const names = heightChoices(fabric, S.view), preset = PRESETS[S.preset];
  if (!names.includes(S.height)) S.height = names.includes(preset.height) ? preset.height : names[0] ?? null;
  $("height").replaceChildren(...names.map((n) => new Option(n, n)));
  if (!names.length) $("height").replaceChildren(new Option(S.view === "terrain" ? "terrain_seeded (built in)" : "none", ""));
  $("height").value = S.height ?? "";
}

function showExtras() {
  const box = $("extras"), names = live.linked.extras;
  box.hidden = !names.length;
  if (box.dataset.names === names.join()) return;
  box.dataset.names = names.join();
  box.querySelectorAll("div").forEach((d) => d.remove());
  for (const n of names) {
    const [, min, max, step] = extraRange(n), host = document.createElement("div");
    box.append(host);
    slider(host, `x-${n}`, [n, min, max, step, extra(n), (v) => String(Number(v.toFixed(2)))], (v) => { S.extras[n] = v; });
  }
}

function showControls() {
  const terrain = S.view === "terrain", off = (el, yes) => { el.disabled = yes; };
  off($("shape"), terrain);
  off($("material"), S.view !== "weave");
  off(sliders.film.input, S.view === "weave" || terrain);
  for (const k of ["frequency", "tiling", "relief"]) off(sliders[k].input, terrain);
  $("preset").value = S.preset;
  document.querySelector(`[name=view][value=${S.view}]`).checked = true;
  for (const k of ["biome", "material", "shape", "seed"]) $(k).value = S[k];
  $("animate").checked = S.animate;
}

const EXTENSION = { webgpu_wgsl: "wgsl", webgl2_glsl: "glsl", javascript_esm: "mjs" };
const code = () => live.fabric.emitTargets()[$("target").value];
function showCode() { if ($("generated").open && live) $("code").textContent = code(); }

// ---- presets
// The reader's edits stay in this browser, one entry to a preset. A browser that stores nothing still keeps them until the page closes.
const place = (key) => `strataweave:source:${key}`;
const known = new Map();      // what this tab last read or wrote there, null for nothing: another tab may have written since
function saved(key) { try { return localStorage.getItem(place(key)); } catch { return undefined; } }
function save() {
  if (changedElsewhere()) return;
  const text = editor.text === presetText(S.preset, stock) ? null : editor.text;
  try {
    if (text === null) localStorage.removeItem(place(S.preset)); else localStorage.setItem(place(S.preset), text);
    known.set(S.preset, text);
  } catch { /* full, or not allowed */ }
}
/** Whether another tab has stored something else for this preset. Until the reader chooses, they are told and nothing is stored over it. */
function changedElsewhere() {
  const now = saved(S.preset);
  if (now !== undefined && (now ?? presetText(S.preset, stock)) === editor.text) known.set(S.preset, now);
  const changed = now !== undefined && now !== known.get(S.preset);
  $("elsewhere").hidden = !changed;
  return changed;
}
/** The text for a preset: this tab's own where it is not what was stored, or else what is stored now. */
function sourceOf(key) {
  const now = saved(key), mine = buffers.get(key);
  if (mine !== undefined && (now === undefined || mine !== (known.get(key) ?? presetText(key, stock)))) return mine;
  known.set(key, now ?? null);
  return now ?? presetText(key, stock);
}
function setView(view) {
  const changed = S.view !== view;
  S.view = view;
  if (changed) homeNext = true;
  showControls();
}
function openPreset(key) {
  buffers.set(S.preset, editor.text);
  const p = PRESETS[key];
  S.preset = key;
  S.height = p.height;
  Object.assign(S, { material: "biome", biome: "arctic", seed: 42, shape: 0 });
  const { light = p.view === "weave" ? [310, 48] : [215, 48], camera, ...rest } = p.set;
  Object.assign(S, rest);
  [sliders.azimuth.value, sliders.elevation.value] = light;
  editor.text = sourceOf(key);
  changedElsewhere();
  query.set("preset", key);
  history.replaceState(null, "", `?${query}${location.hash}`);      // so that a reload comes back here
  S.view = p.view;
  homeNext = true;
  showControls();
  schedule(0);
}

// ---- drawing
let last = null, frames = [], slowFor = 0, timing = false;
document.addEventListener("visibilitychange", () => { last = null; frames = []; });      // a hidden page is given no frames: that gap is not slowness
function resize() {
  const dpr = 2 * Math.sqrt(pixels),       // two pixels to a CSS pixel even where the screen has one: the finest relief needs the averaging
     w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; dirty = true; }
}
function frame(now) {
  requestAnimationFrame(frame);
  const dt = last === null ? 0 : now - last;
  last = now;
  if (!live || !backend || backend.gone) return;
  if (S.animate) {
    const step = Math.min(dt, 250);      // no leap after a stall
    clock += step / 1000;
    if (live.view === "weave") { cam.orbit += step * 0.004; showCamera(); }
    dirty = true;
  }
  resize();
  if (!dirty) { frames = []; $("rate").textContent = `${canvas.width} × ${canvas.height}, still`; return; }
  dirty = false;
  backend.draw(live.program, uniforms());
  if (!dt) return;
  frames.push(dt);
  if (frames.length > 60) frames.shift();
  const total = frames.reduce((a, b) => a + b), mean = total / frames.length;
  if (frames.length < 10 && total < 1000) return;
  if (frames.length % 10 === 0 || now % 250 < dt) $("rate").textContent = `${canvas.width} × ${canvas.height}, ${mean > 100 ? (1000 / mean).toFixed(1) : Math.round(1000 / mean)} fps, ${mean.toFixed(1)} ms`;
  slowFor = mean > 21 && !exporting ? slowFor + dt : 0;
  if (slowFor > 1250 && pixels > 0.25 && !timing) { slowFor = 0; lighten(); }
}
/** Short of 48 fps for a second: draw fewer pixels, but only if drawing is what takes the time and not a browser that shows fewer frames. */
async function lighten() {
  timing = true;
  try {
    const on = backend;
    await on.finish();
    const start = performance.now();
    for (let i = 0; i < 3; i++) on.draw(live.program, uniforms());
    await on.finish();
    if (on === backend && (performance.now() - start) / 3 > 12) { pixels = Math.max(0.25, 0.75 * pixels); frames = []; }
  } catch { /* a lost device is handled by recover() */ } finally { timing = false; last = null; }      // nor is the time this took
}

/** Milliseconds per frame drawn back to back, without the display's limit. */
async function benchmark(count = 60, width = canvas.width, height = canvas.height) {
  canvas.width = width;
  canvas.height = height;
  backend.draw(live.program, uniforms());
  await backend.finish();
  const start = performance.now();
  for (let i = 0; i < count; i += 5) {
    for (let k = 0; k < 5; k++) backend.draw(live.program, uniforms());
    await backend.finish();
  }
  dirty = true;
  return (performance.now() - start) / count;
}

// ---- export
async function makeMap(map, format, size) {
  const { program } = live, base = uniforms(), terrain = live.view === "terrain", name = live.height;
  const block = (kind) => (row) => { const u = base.slice(); u.set([kind, row, size, 0], OFFSETS.bake); return u; };
  const strips = (kind, what) => finite(backend.bake(program, size, block(kind)), what);
  let lo = Infinity, hi = -Infinity;
  if ((map === "height" && format === "png") || (map === "albedo" && !terrain)) {       // the exact range at this size, as Python takes it
    for await (const { data } of strips(2, "height")) for (let i = 0; i < data.length; i += 4) { lo = Math.min(lo, data[i]); hi = Math.max(hi, data[i]); }
    base.set([lo, 1 / Math.max(hi - lo, 1e-6)], OFFSETS.range);
  }
  const notes = recipe(map, format, size, base);
  if (map === "albedo") {
    const src = strips(0, map);
    return format === "png" ? encodePNG(size, src, (d, i, o) => { o[0] = d[i]; o[1] = d[i + 1]; o[2] = d[i + 2]; }, notes)
      : encodeEXR(size, src, ["B", "G", "R"], (d, i, o) => { o[0] = srgbToLinear(d[i + 2]); o[1] = srgbToLinear(d[i + 1]); o[2] = srgbToLinear(d[i]); }, notes);
  }
  const src = strips(1, map);
  if (map === "normal") return format === "png" ? encodePNG(size, src, (d, i, o) => { for (let c = 0; c < 3; c++) o[c] = 0.5 + 0.5 * d[i + c]; }, notes)
    : encodeEXR(size, src, ["B", "G", "R"], (d, i, o) => { o[0] = d[i + 2]; o[1] = d[i + 1]; o[2] = d[i]; }, notes);
  const k = 1 / Math.max(hi - lo, 1e-6);
  return format === "png" ? encodePNG(size, src, (d, i, o) => { o[0] = o[1] = o[2] = (d[i + 3] - lo) * k; }, { ...notes, "Height range": `${lo} ${hi}` })
    : encodeEXR(size, src, ["Y"], (d, i, o) => { o[0] = d[i + 3]; }, notes);
}

/** What it takes to make a map again: the numbers as JSON, and the .sel source. */
function recipe(map, format, size, u) {
  const terrain = live.view === "terrain", { linked } = live, at = (k, n) => [...u.slice(OFFSETS[k], OFFSETS[k] + n)];
  const colours = isBuilding() ? { material: S.material } : { biome: S.biome };
  const made = {
    surface: live.height, map, size, view: live.view, seed: S.seed, phase: phaseNow(), time: clock, frequency: terrain ? 1 : sliders.frequency.value,
    normalScale: normalScale(), parameters: Object.fromEntries(linked.extras.map((n) => [n, extra(n)])), ...(terrain ? { domain: at("domain", 4) } : {}),
    ...(map === "albedo" ? { ...colours, heightRange: [at("range", 1)[0], at("range", 1)[0] + 1 / at("range", 2)[1]] } : {}), ...(map === "normal" ? { green: "up (OpenGL)" } : {}),
    coordinates: terrain ? "x = domain[0] + domain[2] * column / size, z = domain[1] + domain[3] * row / size" : "u = frequency * 2 pi * column / size, v = frequency * 2 pi * row / size",
  };
  const png = format === "png";
  return {
    [png ? "Software" : "software"]: "StrataWeave studio", [png ? "StrataWeave" : "strataweave"]: JSON.stringify(made), [png ? "Selection Calculus" : "selSource"]: live.fabric.source,
    ...(linked.builtin.length ? { [png ? "Selection Calculus built in" : "selBuiltIn"]: stock.slice(linked.builtin) } : {}),
  };
}

/** How far the maps are from repeating every 2 pi: the largest step between opposite edges, as a share of the range of what steps. */
function seam() {
  const n = 64, end = TAU * sliders.frequency.value, along = Float64Array.from({ length: n }, (_, i) => i / n * end), env = environment();
  const at = (a, b, k = n) => {
    const [h, hu, hv, tone, rust] = live.linked.evaluateMaps({ ...env, "@a": a, "@b": b }, k), clip = (v, f) => Array.from(v, (x) => clamp(f(x), 0, 1));
    return [h, hu, hv, ...(isBuilding() ? [clip(tone, (x) => x), clip(rust, (x) => (x - 0.25) * 1.8)] : [])].map((v) => Array.from(v));
  };
  const inside = at(Float64Array.from({ length: n * n }, (_, i) => along[i % n]), Float64Array.from({ length: n * n }, (_, i) => along[Math.floor(i / n)]), n * n);
  const pairs = [[at(0, along), at(end, along)], [at(along, 0), at(along, end)]];
  return Math.max(...inside.map((v, i) => {
    const seen = v.filter(Number.isFinite), range = Math.max(...seen) - Math.min(...seen);
    return Math.max(...pairs.flatMap(([p, q]) => p[i].map((x, j) => Math.abs(x - q[i][j])))) / Math.max(range, 1e-6);
  }));
}

function download(blob, name) {
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

async function exportMaps() {
  const say = (t, bad = false) => { $("exported").textContent = t; $("exported").classList.toggle("error", bad); };
  const maps = [...document.querySelectorAll("#maps input:checked")].map((i) => i.value), format = $("format").value, size = Number($("size").value);
  if (!maps.length) return say("Choose at least one map.", true);
  if (!live || settled !== generation || !$("stale").hidden) return say("Fix the source first: the preview is not what the editor says.", true);
  const drifting = S.animate;
  exporting = true;
  $("export").disabled = true;
  S.animate = false;                      // every map from the same phase
  try {
    const name = live.height, warning = live.view === "terrain" ? " Terrain does not repeat, so the maps have a seam when tiled." : seam() > 1e-6 ? " This surface does not repeat every 2π, so the maps have a seam when tiled." : "";
    let bytes = 0;
    for (const map of maps) {
      say(`Rendering ${map} at ${size} px`);
      const blob = await makeMap(map, format, size);
      bytes += blob.size;
      download(blob, `${name}_${map}_${size}.${format}`);
    }
    say(`Saved ${maps.join(", ")} at ${size} px, ${(bytes / 1048576).toFixed(1)} MB.${warning}`);
  } catch (e) { say(`Export failed: ${e.message ?? e}`, true); } finally {
    exporting = false;
    S.animate = drifting;
    $("export").disabled = false;
  }
}

// ---- backend
async function start(prefer) {
  const reasons = [];
  for (const B of prefer === "webgl2" ? [WebGLBackend] : [WebGPUBackend, WebGLBackend]) {
    const fresh = canvas.cloneNode();      // a canvas keeps the first kind of context it gives, so each try gets its own
    let self = null;
    try {
      self = await B.create(fresh, GRID, (why) => { if (self && self === backend) recover(self.name, why); });
      if (self.gone) throw new Error("the GPU device was lost");
      canvas.replaceWith(fresh);
      canvas = fresh;
      backend = self;
      programs.clear();
      watchCanvas();
      $("backend").textContent = `${self.name}${reasons.length ? ` (${reasons.join("; ")})` : ""}`;
      $("backend").title = self.info.description || [self.info.vendor, self.info.architecture].filter(Boolean).join(" ");
      return;
    } catch (e) { reasons.push(e.message); }
  }
  backend = null;
  throw new Error(`No GPU backend: ${reasons.join("; ")}`);
}
/** Compiles what the editor holds. If nothing is drawn and that does not compile, draws one of these first, without putting it in the editor. */
async function compileOver(...behind) {
  schedule(0);
  await compiled();
  for (const text of behind) if (!live) { schedule(0, text); await compiled(); }
  if (live?.fabric.source !== editor.text) schedule(0);
}
async function recover(name, why) {
  const was = live;
  live = null;
  $("backend").textContent = `${name} stopped`;
  status(`${why}. Restarting`, true);
  try { await start("webgl2"); $("backend").textContent += ` (${name} stopped: ${why})`; await compileOver(...(was?.view === S.view ? [was.fabric.source] : []), presetText(S.preset, stock)); } catch (e) { status(e.message, true); }
}

function watchCanvas() {
  const c = canvas, held = new Map();
  const zoom = (k) => { cam.dist *= k; showCamera(); };
  c.addEventListener("pointerdown", (e) => { c.setPointerCapture(e.pointerId); held.set(e.pointerId, [e.clientX, e.clientY]); });
  c.addEventListener("pointermove", (e) => {
    const was = held.get(e.pointerId);
    if (!was) return;
    const gap = () => { const [p, q] = [...held.values()]; return Math.hypot(p[0] - q[0], p[1] - q[1]); }, before = held.size === 2 ? gap() : 0;
    held.set(e.pointerId, [e.clientX, e.clientY]);
    if (held.size === 2) return zoom(before / Math.max(1, gap()));
    cam.orbit -= (e.clientX - was[0]) * 0.35;
    cam.tilt += (e.clientY - was[1]) * 0.35;
    showCamera();
  });
  for (const t of ["pointerup", "pointercancel"]) c.addEventListener(t, (e) => held.delete(e.pointerId));
  c.addEventListener("wheel", (e) => { e.preventDefault(); zoom(Math.exp(clamp(e.deltaY, -120, 120) * 0.0016)); }, { passive: false });
  c.addEventListener("keydown", (e) => {
    const act = { ArrowLeft: () => { cam.orbit -= 5; }, ArrowRight: () => { cam.orbit += 5; }, ArrowUp: () => { cam.tilt += 5; }, ArrowDown: () => { cam.tilt -= 5; }, "+": () => { cam.dist /= 1.12; }, "=": () => { cam.dist /= 1.12; }, "-": () => { cam.dist *= 1.12; }, Home: resetCamera }[e.key];
    if (!act || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    act();
    showCamera();
  });
}

function watchSplit() {
  const bar = $("split"), set = (v) => { v = clamp(v, 20, 70); bar.setAttribute("aria-valuenow", Math.round(v)); bar.setAttribute("aria-valuetext", `${Math.round(v)} percent`); document.querySelector("main").style.setProperty("--split", `${v}%`); };
  bar.addEventListener("pointerdown", (e) => bar.setPointerCapture(e.pointerId));
  bar.addEventListener("pointermove", (e) => { if (bar.hasPointerCapture(e.pointerId)) set(100 * e.clientX / innerWidth); });
  bar.addEventListener("keydown", (e) => {
    const v = Number(bar.getAttribute("aria-valuenow")), to = { ArrowLeft: v - 2, ArrowRight: v + 2, Home: 20, End: 70 }[e.key];
    if (to !== undefined) { e.preventDefault(); set(to); }
  });
  set(40);
}

// ---- start
let starting = true, begun;
const started = new Promise((r) => { begun = r; });
const editor = new Editor({ area: $("source"), back: $("back"), gutter: document.querySelector(".gutter"), list: $("diagnostics") }, () => { save(); schedule(); });
for (const host of document.querySelectorAll("[data-slider]")) {
  const k = host.dataset.slider;
  sliders[k] = slider(host, k, SLIDERS[k], (v) => {
    const [a, b] = span();
    if (k === "orbit") cam.orbit = v;
    if (k === "tilt") { cam.tilt = v; if (live?.view === "terrain" && v < 1) showCamera(); }
    if (k === "distance") cam.dist = a * (b / a) ** (v / 100);
  });
}
for (const group of new Set(Object.values(PRESETS).map((p) => p.group))) {
  const g = Object.assign(document.createElement("optgroup"), { label: group });
  g.append(...Object.entries(PRESETS).filter(([, p]) => p.group === group).map(([k, p]) => new Option(p.label, k)));
  $("preset").append(g);
}
$("biome").append(...Object.entries(BIOMES).map(([k, b]) => new Option(b.label, k)));
$("material").append(new Option("None: use the biome palette", "biome"), ...Object.entries(SURFACES).map(([k, s]) => new Option(`${s.label}, ${s.tile} m tile`, k)));
$("preset").addEventListener("change", (e) => openPreset(e.target.value));
$("reset").addEventListener("click", () => { buffers.delete(S.preset); editor.text = presetText(S.preset, stock); buffers.set(S.preset, editor.text); save(); S.height = PRESETS[S.preset].height; schedule(0); });
$("use-other").addEventListener("click", () => { buffers.delete(S.preset); editor.text = sourceOf(S.preset); changedElsewhere(); schedule(0); editor.area.focus(); });
$("keep-mine").addEventListener("click", () => { known.set(S.preset, saved(S.preset)); save(); editor.area.focus(); });
addEventListener("storage", () => { if (backend && !starting) changedElsewhere(); });
$("view").addEventListener("change", (e) => { setView(e.target.value); schedule(0); });
$("height").addEventListener("change", (e) => { S.height = e.target.value; schedule(0); });
for (const k of ["biome", "material"]) $(k).addEventListener("change", (e) => { S[k] = e.target.value; dirty = true; });
$("shape").addEventListener("change", (e) => { S.shape = Number(e.target.value); resetCamera(); });
$("seed").addEventListener("input", (e) => { if (e.target.value !== "" && e.target.checkValidity()) { S.seed = Number(e.target.value); dirty = true; } });
$("animate").addEventListener("change", (e) => { S.animate = e.target.checked; });
$("home").addEventListener("click", resetCamera);
$("export").addEventListener("click", exportMaps);
$("generated").addEventListener("toggle", showCode);
$("target").addEventListener("change", showCode);
$("save-code").addEventListener("click", () => live && download(new Blob([code()], { type: "text/plain" }), `strataweave.${EXTENSION[$("target").value]}`));
watchSplit();

window.studio = {
  state: S, sliders, cam, editor, setView, makeMap, benchmark, uniforms,
  get live() { return live; }, get backend() { return backend; }, get canvas() { return canvas; }, get clock() { return clock; },
  recompile: () => schedule(0),
  /** Before the page has started there is no source to open, so this waits. */
  async openPreset(key) {
    if (!Object.hasOwn(PRESETS, key)) throw new Error(`there is no preset '${key}'`);
    if (starting) await started;
    if (!backend) throw new Error("the studio is not running");
    openPreset(key);
  },
  async idle() { await started; await compiled(); },
};
async function compiled() { while (settled !== generation) await new Promise((r) => setTimeout(r, 10)); await queue; }
// index.html has these inactive, and they stay so if the page cannot start: until the reader's stored work is in the editor, a key pressed there would replace it.
function unlock() { editor.area.readOnly = false; for (const k of ["preset", "reset", "view", "height"]) $(k).disabled = false; }

try {
  const res = await fetch("world_fabric.sel");
  if (!res.ok) throw new Error(`world_fabric.sel did not load (${res.status})`);
  stock = new Fabric(await res.text());
  if (!stock.ok) throw new Error(`world_fabric.sel does not compile: line ${stock.errors[0].line}: ${stock.errors[0].message}`);
  const first = Object.hasOwn(PRESETS, query.get("preset") ?? "") ? query.get("preset") : "silk";
  S.preset = first;
  $("preset").value = first;
  editor.text = sourceOf(first);
  await start(query.get("backend"));
  openPreset(first);
  await compileOver(presetText(first, stock));
  unlock();
  requestAnimationFrame(frame);
} catch (e) {
  console.error(e);
  $("backend").textContent = "Not running";
  status(String(e.message ?? e), true);
} finally { starting = false; begun(); }
