// The studio's shading, written once. SOURCE is WGSL restricted to what toGLSL() can translate line by line: every let and
// var carries its type, signatures fit on one line, and there are no pointers or integer arithmetic. So WebGPU and WebGL2
// run the same formulas. Normals come only from the sel_* derivatives: no dpdx/dFdx, no neighbouring samples.

export const UNIFORMS = [
  ["viewProj", "mat4x4f"],
  ["eye", "vec4f"],         // xyz
  ["camR", "vec4f"], ["camU", "vec4f"], ["camF", "vec4f"],     // camera axes, right and up scaled to the edge of the view
  ["light", "vec4f"],       // direction to the sun, intensity
  ["anim", "vec4f"],        // phase, seed, time, frequency
  ["shape", "vec4f"],       // 0 sheet / 1 column / 2 torus, tiling, normal scale, displacement
  ["range", "vec4f"],       // height min, 1 / (max - min), film strength, sea level
  ["field", "vec4f"],       // laplacian scale, speed low, 1 / (speed high - low), laplacian high
  ["zenith", "vec4f"],      // rgb, cloud cover
  ["horizon", "vec4f"],     // rgb, aurora
  ["sea", "vec4f"], ["low", "vec4f"], ["mid", "vec4f"], ["high", "vec4f"], ["peak", "vec4f"],
  ["dark", "vec4f"], ["lite", "vec4f"],      // rgb, roughness
  ["rust", "vec4f"],        // rgb, 1 when the material rusts
  ["metal", "vec4f"],       // dark, light, 1 for a building surface and 0 for a biome
  ["grid", "vec4f"],        // cells along an edge, size of a pixel in the -1..1 of the view
  ["bake", "vec4f"],        // map, first row, size
  ["domain", "vec4f"],      // origin and span of the exported square
];
// The other parameters of the .sel functions come after these, four to a vec4f; a shader declares the ones its surface has.
export const MAX_EXTRAS = 1024;
export const extraSlot = (i) => `U.extra${i >> 2}.${"xyzw"[i & 3]}`;
const SIZE = { mat4x4f: 16, vec4f: 4 };
export const OFFSETS = {};
export const UNIFORM_FLOATS = UNIFORMS.reduce((at, [n, t]) => { OFFSETS[n] = at; return at + SIZE[t]; }, 0) + MAX_EXTRAS;
OFFSETS.extras = UNIFORM_FLOATS - MAX_EXTRAS;

// GPUs may compute sin and cos to no better than 2^-11, and with no promise at all beyond pi. A sharp seam, exp(1100 * (cos(a) - 1)), magnifies
// that a thousandfold, so the .sel functions use these: take out the nearest multiple of pi in two steps, then a polynomial, good to about 1e-7.
export const TRIG = `fn sel_arc(r: f32, n: f32) -> f32 {
  let s: f32 = r * r;
  return (1.0 - 4.0 * fract(0.5 * n)) * (r + r * s * (-0.16666667 + s * (0.008333331 + s * (-0.00019840874 + s * (0.0000027525562 - 0.000000023889859 * s)))));
}
fn sel_sin(x: f32) -> f32 { let n: f32 = round(x * 0.31830989); return sel_arc((x - n * 3.140625) - n * 0.00096765359, n); }
fn sel_cos(x: f32) -> f32 { let n: f32 = round(x * 0.31830989 + 0.5); return sel_arc((x - (n - 0.5) * 3.140625) - (n - 0.5) * 0.00096765359, n); }

`;

const COMMON = `
const PI: f32 = 3.14159265;
const GREEN_UP: vec3f = vec3f(1.0, -1.0, 1.0);      // saved normal maps are OpenGL ones, and v runs down the image

fn to_linear(c: vec3f) -> vec3f { return pow(max(c, vec3f(0.0)), vec3f(2.2)); }
fn film_curve(c: vec3f) -> vec3f { return pow(clamp((c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14), vec3f(0.0), vec3f(1.0)), vec3f(0.45454545)); }
fn sq(x: f32) -> f32 { return x * x; }

fn sky(d: vec3f) -> vec3f {
  let phi: f32 = asin(clamp(d.y, -1.0, 1.0));
  let theta: f32 = atan2(d.z, d.x + 0.00001);
  let elev: f32 = clamp(d.y, 0.0, 1.0);
  let ray: vec3f = vec3f(sel_sky_rayleigh_channel(elev, U.zenith.x, U.horizon.x), sel_sky_rayleigh_channel(elev, U.zenith.y, U.horizon.y), sel_sky_rayleigh_channel(elev, U.zenith.z, U.horizon.z));
  let cloud: f32 = sel_sky_cloud_field(theta, phi, U.anim.y + 0.3 * U.anim.z);
  let mask: f32 = 0.55 * clamp((cloud - (1.0 - U.zenith.w)) * 2.4, 0.0, 1.0) * smoothstep(0.04, 0.12, elev);
  let aurora: f32 = U.horizon.w * sel_sky_aurora_ribbon(theta, phi);
  return to_linear(mix(ray, vec3f(0.96, 0.97, 0.99), mask) + aurora * vec3f(0.10, 0.72, 0.48));
}

fn sky_blur(d: vec3f, rough: f32) -> vec3f {
  let ground: vec3f = 0.30 * to_linear(U.horizon.xyz) + 0.10 * to_linear(U.mid.xyz);
  let mean: vec3f = to_linear(mix(U.horizon.xyz, U.zenith.xyz, 0.35 + 0.20 * d.y));
  let flat_sky: vec3f = mix(mean, vec3f(dot(mean, vec3f(0.33, 0.45, 0.22))), 0.45);
  let above: vec3f = mix(sky(d), flat_sky, smoothstep(0.15, 0.75, rough));
  return mix(ground, above, smoothstep(-0.12 - rough, 0.12 + rough, d.y));
}

fn fresnel(f0: vec3f, c: f32) -> vec3f { return f0 + (vec3f(1.0) - f0) * pow(1.0 - clamp(c, 0.0, 1.0), 5.0); }

fn pbr(n: vec3f, v: vec3f, base: vec3f, rough: f32, metal: f32, f0: vec3f) -> vec3f {
  let l: vec3f = U.light.xyz;
  let h: vec3f = normalize(l + v);
  let nl: f32 = max(dot(n, l), 0.0);
  let nv: f32 = max(dot(n, v), 0.001);
  let a2: f32 = sq(sq(max(rough, 0.05)));
  let k: f32 = sq(rough + 1.0) / 8.0;
  let d: f32 = a2 / (PI * sq(sq(max(dot(n, h), 0.0)) * (a2 - 1.0) + 1.0));
  let g: f32 = 1.0 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k));
  let f: vec3f = fresnel(f0, dot(h, v));
  let sun: vec3f = U.light.w * vec3f(1.0, 0.96, 0.90);
  let direct: vec3f = ((vec3f(1.0) - f) * (1.0 - metal) * base / PI + f * (0.25 * d * g)) * nl * sun;
  let env_f: vec3f = f0 + (max(vec3f(1.0 - rough), f0) - f0) * pow(1.0 - nv, 5.0);
  let ambient: vec3f = (vec3f(1.0) - env_f) * (1.0 - metal) * base * sky_blur(n, 1.0) + env_f * sky_blur(reflect(-v, n), rough);
  return direct + ambient;
}

// Reflectance of a transparent film thick nanometres deep, at 650, 532 and 450 nm.
fn thin_film(c: f32, thick: f32) -> vec3f {
  let inside: f32 = sqrt(1.0 - (1.0 - c * c) / 2.1025);
  return vec3f(0.5) - 0.5 * cos((4.0 * PI * 1.45 * thick * inside) / vec3f(650.0, 532.0, 450.0));
}

fn strata(t: f32) -> vec3f {
  return vec3f(sel_strata_channel(t, U.low.x, U.mid.x, U.high.x), sel_strata_channel(t, U.low.y, U.mid.y, U.high.y), sel_strata_channel(t, U.low.z, U.mid.z, U.high.z));
}
`;

const SURFACE = `
struct Frame { p: vec3f, eu: vec3f, ev: vec3f, n: vec3f, uv: vec2f, unit: f32 };

// A point of the sheet, column or torus: where it is, its unit tangents along u and v, its normal, and the length of one radian of v.
fn frame_at(ab: vec2f) -> Frame {
  let t: f32 = U.shape.y;
  let th: f32 = 2.0 * PI * ab.x;
  let ph: f32 = 2.0 * PI * ab.y;
  let out_dir: vec3f = vec3f(sin(th), 0.0, cos(th));
  let around: vec3f = vec3f(cos(th), 0.0, -sin(th));
  let up: vec3f = vec3f(0.0, 1.0, 0.0);
  if (U.shape.x < 0.5) { return Frame(vec3f(2.0 * ab.x - 1.0, 0.0, 2.0 * ab.y - 1.0), vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), up, 2.0 * PI * t * ab, 1.0 / (PI * t)); }
  if (U.shape.x < 1.5) { return Frame(0.7 * out_dir + 1.1 * (1.0 - 2.0 * ab.y) * up, around, -up, out_dir, 2.0 * PI * t * ab * vec2f(2.0, 1.0), 0.35 / t); }
  let n: vec3f = cos(ph) * out_dir + sin(ph) * up;
  return Frame(0.8 * out_dir + 0.36 * n, around, cos(ph) * up - sin(ph) * out_dir, n, 2.0 * PI * t * ab * vec2f(2.0, 1.0), 0.36 / t);
}

// normalize(-dh/du * scale, -dh/dv * scale, 1). h is read at frequency * (u, v), so the chain rule brings the frequency out.
fn tangent_normal(s: SelSurface) -> vec3f {
  let k: f32 = U.shape.z * U.anim.w;
  return normalize(vec3f(-s.hu * k, -s.hv * k, 1.0));
}

fn mesh_point(ab: vec2f) -> vec3f {
  let f: Frame = frame_at(ab);
  let s: SelSurface = sel_surface(f.uv.x * U.anim.w, f.uv.y * U.anim.w);
  return f.p + f.n * (s.h * U.shape.z * f.unit * U.shape.w);
}

fn rust_of(s: SelSurface) -> f32 { return U.rust.w * clamp((s.rust - 0.25) * 1.8, 0.0, 1.0); }

fn tone_of(s: SelSurface) -> f32 { return mix(clamp((s.h - U.range.x) * U.range.y, 0.0, 1.0), clamp(s.tone, 0.0, 1.0), HAS_TONE); }

// sRGB, as src/strataweave bakes it.
fn albedo_of(s: SelSurface) -> vec3f {
  if (U.metal.z < 0.5) { return clamp(strata(clamp((s.h - U.range.x) * U.range.y, 0.0, 1.0)), vec3f(0.0), vec3f(1.0)); }
  return clamp(mix(mix(U.dark.xyz, U.lite.xyz, tone_of(s)), U.rust.xyz, rust_of(s)), vec3f(0.0), vec3f(1.0));
}

fn shade_sky(ndc: vec2f) -> vec3f {
  let r: f32 = dot(ndc, ndc);
  let glow: vec3f = to_linear(mix(U.zenith.xyz, U.horizon.xyz, 0.35 - 0.25 * ndc.y));
  return film_curve(glow * (0.10 - 0.03 * r) + vec3f(0.004, 0.005, 0.008));
}

//MATERIAL
fn shade_at(uv: vec2f, f: Frame, v: vec3f) -> vec3f {
  let s: SelSurface = sel_surface(uv.x * U.anim.w, uv.y * U.anim.w);
  let t: vec3f = tangent_normal(s);
  let front: vec3f = normalize(t.x * f.eu + t.y * f.ev + t.z * f.n);
  let n: vec3f = front * mix(-1.0, 1.0, step(0.0, dot(f.n, v)));
  return film_curve(shade_material(s, n, v));
}

// How far (u, v) moves when the view moves by d: d carried along the line of sight onto the tangent plane.
fn across(d: vec3f, f: Frame, v: vec3f) -> vec2f {
  let c: f32 = dot(f.n, v);
  let q: vec3f = d - v * (dot(d, f.n) / mix(-1.0, 1.0, step(0.0, c)) / max(abs(c), 0.1));
  return vec2f(dot(q, f.eu), dot(q, f.ev)) / f.unit;
}

// Four samples inside the pixel, placed from the geometry of the view, so that relief finer than a pixel averages instead of flickering.
fn shade_mesh(ab: vec2f, p: vec3f) -> vec3f {
  let f: Frame = frame_at(ab);
  let to_eye: vec3f = U.eye.xyz - p;
  let v: vec3f = normalize(to_eye);
  let depth: f32 = -dot(to_eye, U.camF.xyz);
  let dx: vec2f = across(U.camR.xyz * (U.grid.y * depth), f, v);
  let dy: vec2f = across(U.camU.xyz * (U.grid.z * depth), f, v);
  let c: vec3f = shade_at(f.uv + 0.125 * dx + 0.375 * dy, f, v) + shade_at(f.uv - 0.375 * dx + 0.125 * dy, f, v)
    + shade_at(f.uv - 0.125 * dx - 0.375 * dy, f, v) + shade_at(f.uv + 0.375 * dx - 0.125 * dy, f, v);
  return 0.25 * c;
}

fn bake(texel: vec2f) -> vec4f {
  let uv: vec2f = U.domain.xy + U.domain.zw * texel / U.bake.z;
  let s: SelSurface = sel_surface(uv.x * U.anim.w, uv.y * U.anim.w);
  if (U.bake.x < 0.5) { return vec4f(albedo_of(s), 1.0); }
  if (U.bake.x < 1.5) { return vec4f(tangent_normal(s) * GREEN_UP, s.h); }
  return vec4f(s.h, s.hu * U.anim.w, s.hv * U.anim.w, s.lap * U.anim.w * U.anim.w);
}
`;

const WEAVE = `
fn shade_material(s: SelSurface, n: vec3f, v: vec3f) -> vec3f {
  let base: vec3f = to_linear(albedo_of(s));
  let tone: f32 = tone_of(s);
  let rust: f32 = rust_of(s);
  let building: f32 = U.metal.z;
  let rough: f32 = mix(0.72, mix(mix(U.dark.w, U.lite.w, tone), 0.9, rust), building);
  let metal: f32 = building * mix(mix(U.metal.x, U.metal.y, smoothstep(0.2, 0.7, tone)), 0.0, rust);
  return pbr(n, v, base, rough, metal, mix(vec3f(0.04), base, metal));
}
`;

const SILK = `
fn shade_material(s: SelSurface, n: vec3f, v: vec3f) -> vec3f {
  let nv: f32 = clamp(dot(n, v), 0.0, 1.0);
  let film: vec3f = thin_film(nv, 430.0 + 190.0 * s.h);
  let weft: vec3f = to_linear(mix(U.zenith.xyz, U.mid.xyz, 0.35 + 0.3 * tone_of(s))) * 0.45;
  let f0: vec3f = mix(vec3f(0.05), film * 0.75 + 0.04, U.range.z);
  let cloth: vec3f = pbr(n, v, weft, 0.34, 0.0, f0);
  let slope: f32 = sqrt(s.hu * s.hu + s.hv * s.hv) + 0.35;
  let thread: f32 = exp(-5.5 * sq(abs(sin(14.0 * s.h)) / clamp(0.18 * slope, 0.06, 0.45)));
  let sheen: vec3f = pow(1.0 - nv, 3.0) * (0.25 * vec3f(1.0) + 0.5 * film);
  return cloth + sheen * 0.5 + 0.10 * thread * (vec3f(0.6) + 0.4 * film);
}
`;

// Light gathers where the laplacian of the stream function changes sign; the ribbons are its streamlines, along the curl (-dh/dv, dh/du).
const CAUSTICS = `
fn shade_material(s: SelSurface, n: vec3f, v: vec3f) -> vec3f {
  let curl: vec2f = vec2f(-s.hv, s.hu);
  let speed: f32 = length(curl);
  let fast: f32 = clamp((speed - U.field.y) * U.field.z, 0.0, 1.0);
  let sheet: f32 = exp(-3.8 * sq(s.lap * U.field.x)) * fast;
  let ribbon: f32 = exp(-6.5 * sq(abs(sin(13.0 * s.h)) / clamp(0.16 * speed + 0.05, 0.06, 0.36)));
  let swirl: f32 = clamp(abs(s.lap) * U.field.w, 0.0, 1.0);
  let hue: f32 = 0.5 + 0.5 * (curl.y + 0.6 * s.h * curl.x) / (speed + 0.001) * 0.9;
  let nv: f32 = clamp(dot(n, v), 0.0, 1.0);
  let film: vec3f = thin_film(nv, 380.0 + 260.0 * swirl + 120.0 * s.h);
  let hot: vec3f = sheet * vec3f(1.05 * (0.95 - 0.50 * hue), 0.80 * (0.62 + 0.28 * hue), 0.92 * (0.35 + 0.65 * hue));
  let lines: vec3f = ribbon * vec3f(0.68 * (0.40 + 0.60 * hue), 0.82 * (0.78 - 0.20 * hue), 0.95 * (0.90 - 0.30 * hue));
  let deep: vec3f = vec3f(0.20 * swirl * swirl, 0.10 * swirl * swirl, 0.44 * pow(swirl, 1.7));
  let water: vec3f = pbr(n, v, to_linear(U.sea.xyz) * 0.25, 0.14, 0.0, mix(vec3f(0.03), film * 0.55, U.range.z));
  return 0.75 * water + 1.1 * hot * mix(vec3f(1.0), 1.6 * film, 0.6 * U.range.z) + 0.40 * lines + 0.5 * deep;
}
`;

const TERRAIN = `
fn view_ray(ndc: vec2f) -> vec3f { return normalize(U.camF.xyz + ndc.x * U.camR.xyz + ndc.y * U.camU.xyz); }

fn with_sun(d: vec3f) -> vec3f {
  let c: f32 = max(dot(d, U.light.xyz), 0.0);
  return sky(d) + U.light.w * vec3f(1.0, 0.9, 0.75) * (4.0 * smoothstep(0.99985, 0.99995, c) + 0.05 * pow(c, 350.0) + 0.03 * pow(c, 24.0));
}

fn haze(c: vec3f, d: vec3f, dist: f32) -> vec3f {
  let air: vec3f = sky(normalize(vec3f(d.x, 0.03, d.z)));
  return mix(c, air, 1.0 - exp(-pow(dist / 5200.0, 1.5)));
}

// The sea where the ray d from the eye meets it, over a bed of colour bed seen through deep metres of water.
fn ocean(d: vec3f, bed: vec3f, deep: f32) -> vec3f {
  let dist: f32 = (U.range.w * U.shape.z - U.eye.y) / min(d.y, -0.0001);
  let p: vec2f = U.eye.xz + d.xz * dist;
  let fade: f32 = 1.0 / (1.0 + sq(dist / 900.0));
  let w: SelWater = sel_water(p.x, p.y);
  let r1: SelWeave = sel_weave(p.x * 0.31 + 0.5 * U.anim.z, p.y * 0.31);
  let r2: SelWeave = sel_weave(p.y * 0.11 - 0.3 * U.anim.z, p.x * 0.11);
  let n: vec3f = normalize(vec3f(-(w.hx + fade * (0.018 * r1.hu + 0.020 * r2.hv)), 1.0, -(w.hz + fade * (0.018 * r1.hv + 0.020 * r2.hu))));
  let nv: f32 = clamp(dot(n, -d), 0.02, 1.0);
  let f: f32 = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
  let r: vec3f = reflect(d, n);
  let up: vec3f = normalize(vec3f(r.x, abs(r.y) + 0.01, r.z));
  let glint: f32 = pow(max(dot(up, U.light.xyz), 0.0), 420.0) * U.light.w * 3.0;
  let lit: f32 = 0.35 + 0.25 * U.light.w * max(U.light.y, 0.0);
  let body: vec3f = mix(to_linear(U.sea.xyz) * lit, bed * vec3f(0.55, 0.85, 0.9), exp(-deep * vec3f(0.22, 0.11, 0.09)));
  return haze(mix(body, sky(up), f) + vec3f(glint), d, dist);
}

fn land_albedo(s: SelSurface, detail: f32) -> vec3f {
  let above: f32 = s.h - U.range.w;
  let slope: f32 = sqrt(s.hu * s.hu + s.hv * s.hv);
  let t: f32 = clamp((above + 6.0 * detail) / 130.0, 0.0, 1.0);
  let ground: vec3f = mix(strata(sqrt(t)), U.high.xyz, smoothstep(0.55, 1.1, slope + 0.12 * detail));
  let snow: vec3f = mix(ground, U.peak.xyz, smoothstep(120.0, 165.0, above + 14.0 * detail - 30.0 * slope));
  return clamp(mix(U.low.xyz, snow, smoothstep(1.5, 7.0, above + 2.0 * detail)) * (1.0 + 0.10 * detail), vec3f(0.0), vec3f(1.0));
}

fn mesh_point(ab: vec2f) -> vec3f {
  let q: vec2f = U.domain.xy + U.domain.zw * ab;
  return vec3f(q.x, sel_surface(q.x, q.y).h * U.shape.z, q.y);
}

fn shade_sky(ndc: vec2f) -> vec3f {
  let d: vec3f = view_ray(ndc);
  if (d.y < -0.0005) { return film_curve(ocean(d, vec3f(0.0), 1000.0)); }
  return film_curve(with_sun(normalize(vec3f(d.x, max(d.y, 0.0), d.z))));
}

fn shade_mesh(ab: vec2f, p: vec3f) -> vec3f {
  let to_eye: vec3f = U.eye.xyz - p;
  let dist: f32 = length(to_eye);
  let v: vec3f = to_eye / dist;
  let s: SelSurface = sel_surface(p.x, p.z);
  let near_by: f32 = 1.0 / (1.0 + sq(dist / 400.0));
  let w: SelWeave = sel_weave(p.x * 0.31 + 0.12 * p.z, p.z * 0.31 - 0.12 * p.x);
  let g: SelWeave = sel_weave(p.z * 0.029, p.x * 0.029);
  let bump: vec2f = 0.030 * near_by * vec2f(w.hu, w.hv) + 0.030 * vec2f(g.hv, g.hu);
  let n: vec3f = normalize(vec3f(-s.hu * U.shape.z - bump.x, 1.0, -s.hv * U.shape.z - bump.y));
  let base: vec3f = to_linear(land_albedo(s, 0.5 * near_by * w.h + 0.6 * g.h));
  let lit: vec3f = pbr(n, v, base, 0.9, 0.0, vec3f(0.03));
  let sea: f32 = mix(U.range.w, sel_water(p.x, p.z).h, 0.6) * U.shape.z;
  if (p.y < sea && U.eye.y > sea) {
    let deep: f32 = (sea - p.y) / max(v.y, 0.12);
    let foam: f32 = 0.35 * (1.0 - smoothstep(0.0, 1.1 * U.shape.z, sea - p.y));
    return film_curve(mix(ocean(-v, lit, deep), vec3f(0.85), foam));
  }
  return film_curve(haze(lit, -v, dist));
}

fn bake(texel: vec2f) -> vec4f {
  let q: vec2f = U.domain.xy + U.domain.zw * texel / U.bake.z;
  let s: SelSurface = sel_surface(q.x, q.y);
  if (U.bake.x < 0.5) { return vec4f(land_albedo(s, 0.6 * sel_weave(q.y * 0.029, q.x * 0.029).h), 1.0); }
  if (U.bake.x < 1.5) { return vec4f(normalize(vec3f(-s.hu * U.shape.z, -s.hv * U.shape.z, 1.0)) * GREEN_UP, s.h); }
  return vec4f(s.h, s.hu, s.hv, s.lap);
}
`;

const onSurface = (material) => SURFACE.replace("//MATERIAL", material);      // GLSL needs a function before its use
export const VIEWS = { silk: onSurface(SILK), weave: onSurface(WEAVE), caustics: onSurface(CAUSTICS), terrain: TERRAIN };

const GLSL_TYPE = { f32: "float", vec2f: "vec2", vec3f: "vec3", vec4f: "vec4", mat4x4f: "mat4" };
const glslType = (t) => GLSL_TYPE[t] ?? t;
export function toGLSL(src) {
  return src
    .replace(/^(\s*)struct (\w+) \{(.*)\};$/gm, (_, s, n, body) => `${s}struct ${n} {${body.replace(/(\w+): (\w+),?/g, (_, f, t) => `${glslType(t)} ${f};`)} };`)
    .replace(/\bfn (\w+)\((.*?)\) -> (\w+) \{/g, (_, n, ps, r) => `${glslType(r)} ${n}(${ps.replace(/(\w+): (\w+)/g, (_, p, t) => `${glslType(t)} ${p}`)}) {`)
    .replace(/\bconst (\w+): (\w+) =/g, (_, n, t) => `const ${glslType(t)} ${n} =`)
    .replace(/\b(?:let|var) (\w+): (\w+) =/g, (_, n, t) => `${glslType(t)} ${n} =`)
    .replace(/\bvec([234])f\(/g, "vec$1(")
    .replace(/\batan2\(/g, "atan(");
}

const FULLSCREEN = "vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0";

/** The complete WGSL module and GLSL programs for a view, given the sel_* source written in the same WGSL subset and how many extra parameters it reads. */
export function assemble(view, sel, extras) {
  const uniforms = [...UNIFORMS, ...Array.from({ length: Math.ceil(extras / 4) }, (_, i) => [`extra${i}`, "vec4f"])];
  const body = COMMON.replace("fn sky(", sel + "\nfn sky(") + VIEWS[view], fields = (map) => uniforms.map(([n, t]) => map(n, t)).join(" ");
  const wgsl = `struct Uniforms { ${fields((n, t) => `${n}: ${t},`)} };
@group(0) @binding(0) var<uniform> U: Uniforms;
${body}
struct MeshOut { @builtin(position) pos: vec4f, @location(0) ab: vec2f, @location(1) p: vec3f };
struct FlatOut { @builtin(position) pos: vec4f, @location(0) ndc: vec2f };
@vertex fn vs_mesh(@builtin(vertex_index) i: u32) -> MeshOut {
  let n: u32 = u32(U.grid.x) + 1u;
  let ab: vec2f = vec2f(f32(i % n), f32(i / n)) / U.grid.x;
  let p: vec3f = mesh_point(ab);
  return MeshOut(U.viewProj * vec4f(p, 1.0), ab, p);
}
@fragment fn fs_mesh(in: MeshOut) -> @location(0) vec4f { return vec4f(shade_mesh(in.ab, in.p), 1.0); }
@vertex fn vs_flat(@builtin(vertex_index) i: u32) -> FlatOut { let q: vec2f = ${FULLSCREEN}; return FlatOut(vec4f(q, 1.0, 1.0), q); }
@fragment fn fs_sky(in: FlatOut) -> @location(0) vec4f { return vec4f(shade_sky(in.ndc), 1.0); }
@fragment fn fs_bake(in: FlatOut) -> @location(0) vec4f { return bake(floor(in.pos.xy) + vec2f(0.0, U.bake.y)); }
`;
  const head = `#version 300 es
precision highp float;
precision highp int;
layout(std140) uniform Uniforms { ${fields((n, t) => `${glslType(t)} ${n};`)} } U;
${toGLSL(body)}
`;
  const flat = `${head}out vec2 ndc;
void main() { int i = gl_VertexID; ndc = vec2(float((i << 1) & 2), float(i & 2)) * 2.0 - 1.0; gl_Position = vec4(ndc, 1.0, 1.0); }
`;
  return {
    wgsl,
    glsl: {
      mesh: [`${head}out vec2 ab; out vec3 p;
void main() {
  int n = int(U.grid.x) + 1;
  ab = vec2(float(gl_VertexID % n), float(gl_VertexID / n)) / U.grid.x;
  p = mesh_point(ab);
  gl_Position = U.viewProj * vec4(p, 1.0);
}
`, `${head}in vec2 ab; in vec3 p; out vec4 color;
void main() { color = vec4(shade_mesh(ab, p), 1.0); }
`],
      sky: [flat, `${head}in vec2 ndc; out vec4 color;
void main() { color = vec4(shade_sky(ndc), 1.0); }
`],
      bake: [flat, `${head}in vec2 ndc; out vec4 color;
void main() { color = bake(floor(gl_FragCoord.xy) + vec2(0.0, U.bake.y)); }
`],
    },
  };
}
