// The palettes of src/strataweave/__init__.py (BIOMES, BUILDING_SURFACES), number for number; test_studio.py compares them.
export const BIOMES = {
  beach: { label: "Tropical Coral Atoll", zenith: [0.08, 0.42, 0.82], horizon: [0.62, 0.88, 0.98], sea: [0.02, 0.36, 0.52], low: [0.93, 0.87, 0.68], mid: [0.24, 0.62, 0.26], high: [0.36, 0.42, 0.34], peak: [0.88, 0.90, 0.92], cloud: 0.42, aurora: 0 },
  desert: { label: "Red-Rock Badlands", zenith: [0.18, 0.36, 0.68], horizon: [0.94, 0.72, 0.48], sea: [0.06, 0.24, 0.34], low: [0.86, 0.64, 0.38], mid: [0.76, 0.38, 0.20], high: [0.54, 0.24, 0.14], peak: [0.92, 0.82, 0.68], cloud: 0.18, aurora: 0 },
  jungle: { label: "Emerald Rainforest", zenith: [0.07, 0.30, 0.52], horizon: [0.56, 0.78, 0.74], sea: [0.02, 0.26, 0.30], low: [0.46, 0.42, 0.26], mid: [0.10, 0.46, 0.16], high: [0.16, 0.34, 0.18], peak: [0.64, 0.70, 0.66], cloud: 0.68, aurora: 0 },
  volcanic: { label: "Obsidian Caldera", zenith: [0.06, 0.05, 0.08], horizon: [0.48, 0.18, 0.10], sea: [0.04, 0.08, 0.12], low: [0.16, 0.14, 0.15], mid: [0.22, 0.20, 0.22], high: [0.34, 0.26, 0.24], peak: [0.92, 0.34, 0.10], cloud: 0.58, aurora: 0 },
  arctic: { label: "Glacial Fjord", zenith: [0.04, 0.12, 0.28], horizon: [0.52, 0.72, 0.88], sea: [0.02, 0.16, 0.28], low: [0.68, 0.76, 0.82], mid: [0.80, 0.88, 0.94], high: [0.52, 0.58, 0.66], peak: [0.96, 0.98, 1.00], cloud: 0.35, aurora: 0.85 },
  martian: { label: "Ochre Rift", zenith: [0.24, 0.12, 0.10], horizon: [0.84, 0.48, 0.30], sea: [0.18, 0.10, 0.08], low: [0.68, 0.34, 0.18], mid: [0.56, 0.24, 0.14], high: [0.40, 0.18, 0.12], peak: [0.88, 0.66, 0.52], cloud: 0.22, aurora: 0 },
};

// rough and metal run from the dark end of the tone to the light one; metal belongs to the studio, the rest to Python.
export const SURFACES = {
  concrete: { label: "Board-formed cast concrete", dark: [0.46, 0.45, 0.43], light: [0.80, 0.79, 0.76], tile: 4, rust: null, rough: [0.92, 0.78], metal: [0, 0] },
  block: { label: "Concrete block", dark: [0.44, 0.44, 0.42], light: [0.78, 0.77, 0.74], tile: 3.2, rust: null, rough: [0.95, 0.85], metal: [0, 0] },
  corrugated: { label: "Corrugated galvanised steel", dark: [0.50, 0.53, 0.55], light: [0.68, 0.70, 0.71], tile: 6, rust: [0.45, 0.22, 0.10], rough: [0.42, 0.30], metal: [0.9, 0.9] },
  plate: { label: "Riveted steel plate", dark: [0.22, 0.25, 0.28], light: [0.52, 0.56, 0.60], tile: 8, rust: null, rough: [0.55, 0.34], metal: [0.85, 0.9] },
  glass: { label: "Glass curtain wall", dark: [0.07, 0.13, 0.19], light: [0.74, 0.77, 0.80], tile: 13, rust: null, rough: [0.04, 0.35], metal: [0, 0.9] },
};
