// What each preset puts in the editor, and the view it opens with. sel names definitions of world_fabric.sel; the buffer gets
// those and everything they call.
const building = (key, label, extra = []) => ({ label, group: "Architectural weaves", view: "weave", height: `${key}_height`, sel: [`${key}_height`, `${key}_du`, `${key}_dv`, ...(extra.length ? extra : [`${key}_tone`])], set: { material: key } });

export const PRESETS = {
  silk: { label: "Silk manifold", group: "Manifolds", view: "silk", height: "silk_manifold", sel: ["silk_manifold", "silk_du", "silk_dv"], set: { biome: "arctic", light: [215, 48] } },
  caustics: { label: "Stream-function caustics", group: "Manifolds", view: "caustics", height: "caustic_psi", sel: ["caustic_psi", "caustic_curl_x", "caustic_curl_y", "caustic_laplacian"], set: { biome: "jungle" } },
  strata: { label: "Strata weave", group: "Architectural weaves", view: "weave", height: "fbm_weave", sel: ["fbm_weave", "bump_du", "bump_dv", "strata_channel"], set: { material: "biome", biome: "desert" } },
  concrete: building("concrete", "Board-formed concrete"),
  block: building("block", "Concrete block"),
  corrugated: { ...building("corrugated", "Corrugated steel", ["corrugated_rust"]), set: { material: "corrugated", light: [215, 48] } },
  plate: { ...building("plate", "Riveted steel plate"), set: { material: "plate", light: [215, 48] } },
  glass: { ...building("glass", "Glass curtain wall"), set: { material: "glass", light: [320, 38], camera: [24, 28, 4, -0.1] } },
  terrain: { label: "Continental terrain", group: "World", view: "terrain", height: "terrain_seeded", sel: ["terrain_seeded", "terrain_dx", "terrain_dz", "water", "strata_channel"], set: { biome: "beach", seed: 7, light: [100, 34] } },
  sky: { label: "Sky, clouds and aurora", group: "World", view: "terrain", height: "terrain_seeded", sel: ["sky_cloud_field", "sky_aurora_ribbon", "sky_rayleigh_channel"], set: { biome: "arctic", seed: 7, light: [200, 10], camera: [20, 5, 1900, 620] } },
  own: {
    label: "Your own surface", group: "Yours", view: "silk", height: "h", set: { biome: "martian" },
    text: `-- Your own surface. Edit it: the picture follows as you type.
-- The first two parameters are the coordinates. phase, seed and time are filled in for
-- you, and any other parameter gets its own slider. Built in: + - * / ^ sin cos exp sqrt.
-- Whole-number frequencies in u and v repeat every 2*pi, so exported maps tile.

ripple(u, v, k) = sin(k * u + 1.2 * cos(2.0 * v)) * cos(3.0 * v - 0.8 * sin(u))

h(u, v, phase, k) = 0.34 * ripple(u, v + phase, k) + 0.12 * cos(5.0 * u + 4.0 * v)

h_du(u, v, phase, k) = '[u] h(u, v, phase, k)
h_dv(u, v, phase, k) = '[v] h(u, v, phase, k)
`,
  },
  file: { label: "All of world_fabric.sel", group: "Yours", view: "weave", height: "plate_height", sel: null, set: { material: "plate", light: [215, 48] } },
};

export const presetText = (key, stock) => PRESETS[key].text ?? (PRESETS[key].sel ? stock.slice(PRESETS[key].sel) : stock.source);

/** Starting value, slider range and step of a .sel parameter the studio has no control for. */
export const EXTRA = { c0: [1.1, 0, 2, 0.01], c1: [0.9, 0, 2, 0.01], c2: [5, -60, 60, 1], w0: [1, -3, 3, 0.05], wz0: [1, -3, 3, 0.05] };
export const extraRange = (name) => EXTRA[name] ?? [2, -8, 8, 0.05];
