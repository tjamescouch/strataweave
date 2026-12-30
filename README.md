# StrataWeave

[![Analytical Gradient Silk & Thin-Film Normal Manifold](files/images/01_analytical_silk_manifold.png)](https://tjamescouch.github.io/strataweave/)

**[Open it in your browser](https://tjamescouch.github.io/strataweave/)**

100% MIT procedural differential fabric, analytical tangent-space bump normals, spectral wave caustics, and multi-strata surface weaves authored directly in **Selection Calculus (`.sel`)** ([`files/sel/world_fabric.sel`](files/sel/world_fabric.sel)) and lowered AST-to-AST to **Apple Metal (`.metal`) / C++**, **WebGL2 GLSL (`#version 300 es`)**, **WebGPU WGSL**, **JavaScript ESM**, and **NumPy**.

## Pure `.sel` Differential Manifolds & Weaves

### 1. Second-Order Laplacian (`'[u] '[u] + '[v] '[v]`) & Symplectic Curl Caustics
![Second-Order Laplacian & Symplectic Curl Caustics](files/images/02_laplacian_curl_caustics.png)

### 2. Six Pure-`.sel` Tactile Micro-Relief Strata Swatches
![Six Pure-SEL Tactile Micro-Relief Swatches](files/images/03_six_strata_micro_reliefs.png)

### 3. Building Surfaces: Cast Concrete, Concrete Block, Corrugated Steel, Riveted Plate & Glass Curtain Wall
![Building surfaces: albedo, SEL bump normals, lit](files/images/04_building_surfaces.png)

Section 9 of `world_fabric.sel`. Each surface has a height field and a tone (or rust) field.
Every frequency is a whole number, so the tiles repeat without a seam. The bump normals are the
height's own `'[u]` / `'[v]` derivatives, differentiated symbolically from the `.sel` and lowered to
every target. `synthesize_building_surface(key)` bakes one into albedo, height and normal maps.
The tests check those derivatives against finite differences and check that every surface is periodic.
Columns: albedo, normal map, and two tiles lit side by side.

| key | surface | tile |
| --- | --- | --- |
| `concrete` | board-formed cast concrete: 8 form boards, tie holes, bug holes, runoff streaks | 4 m |
| `block` | concrete block: 8 courses of 4, alternate courses offset by half a block | 3.2 m |
| `corrugated` | corrugated galvanised steel: 24 ribs, lapped sheets, rust streaks from the laps | 6 m |
| `plate` | riveted steel plate: 4 x 2 plates, rivet rows along each seam | 8 m |
| `glass` | glass curtain wall: 6 bays x 4 floors, proud mullions and transoms, spandrel bands, slightly bowed panes | 13 m |

## Browser studio

![The studio: a .sel source beside the surface it describes](files/images/05_browser_studio.png)

[`viewer/`](viewer/) is a static page. Type a surface in `.sel` on the left and see it lit on the right. The page parses the
source, differentiates it, writes the shaders and exports the maps itself; there is no server behind it.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Then open <http://127.0.0.1:8000/viewer/>. Opening the file directly does not work, because browsers do not load modules from
`file://`. `?preset=terrain` picks what to open with, and `?backend=webgl2` skips WebGPU.
[`.github/workflows/pages.yml`](.github/workflows/pages.yml) publishes the page when `main` changes, once Pages is set to
"GitHub Actions" in the repository's settings.

- **Source.** Presets take their text from `world_fabric.sel`. In your own surface the first two parameters are the coordinates;
  `phase`, `seed` and `time` are supplied, and any other parameter gets a slider. While the source has an error, the last version
  that compiled stays on screen and is labelled as such. Your edits are kept in the browser, preset by preset, until you press
  Restore preset. If another tab changes them, the page says so and lets you pick which to keep.
- **Views.** Silk with a thin film, architectural weaves, caustics, and terrain under the sky, clouds and aurora. Sheets can be bent into
  a column or a torus.
- **Export.** Albedo, height and normal maps from 256 to 4096 px, as 8-bit PNG or 32-bit float EXR. In EXR the albedo is linear and
  the height is the raw value; in PNG the height is stretched to 0..255. Row 0 is `v = 0`. Normal maps follow the OpenGL
  convention: green is brighter where the surface faces the top of the image. For an engine that wants DirectX normals, invert green.
  Every file carries the `.sel` source and the numbers it was made with, as `iTXt` text in a PNG and string attributes in an EXR.

WebGPU is used when the browser has it and WebGL2 otherwise, with the same formulas. The shaders carry their own sine and cosine:
WebGPU promises only 2^-11 for the built-in ones, and the sharp seams of the building surfaces magnify that.

### What was checked

`test/test_studio.py` runs with the other tests. It needs node, Chrome and OpenCV, and skips what it cannot run.

```sh
PYTHONPATH=src python3 -m unittest discover -s test
```

- The browser's parser gives the Python parser's syntax trees, and every function of `world_fabric.sel` gives Python's values.
- Every declared derivative matches fourth-order finite differences and, value by value, a complex step. The C++ source compiles alone and gives NumPy's values.
- Every preset compiles and draws in Chrome on WebGPU and on WebGL2. Heights, slopes and normals read back from the GPU match Python's.
- PNG and EXR files read back with OpenCV match `synthesize_building_surface` and `synthesize_tileable_textures`.
- Typing, errors, rejected shaders, a lost GPU, every slider, keyboard use and control names.

These passed on an Apple M3 Ultra and on Chrome's software adapter (`STRATAWEAVE_SOFTWARE_GPU=1`), which is what CI uses. Only Chrome was tried.
Where a software adapter hands the page a blank copy of a WebGPU canvas, the pictures are checked in the canvas's own texture; the log says when.

Frame rate on the M3 Ultra in Chrome, every view, both backends: 60 fps at 1714 x 1056, the limit of the display clock. Drawing one frame at
1920 x 1080 takes 1.0 to 2.7 ms on WebGPU and 1.5 to 4.8 ms on WebGL2. No slower GPU was measured; when one falls short, the page lowers its
resolution. To measure yours:

```sh
python3 test/chrome.py
```

### Known limits

- The silk and caustic surfaces do not repeat every 2π, so their maps have a seam when tiled, and so do columns and tori made of them. The page says so on export.
- Shaders use 32-bit numbers. Slopes on the sharpest seams differ from Python's by up to about 0.002.
- There are no cast shadows. The cloud and aurora fields pinch together straight overhead, as they do in the `.sel`.
- EXR files are not compressed: a 4096 px normal map is about 200 MB.
- `viewer/world_fabric.sel` is a symbolic link to the one in `files/sel/`. A Windows checkout needs `core.symlinks` on.
- The page reads definitions built from `+ - * / ^ sin cos exp sqrt` and gradients. It refuses the rest of the language and says where.

## Repository Layout

- [`.github/`](.github/) — Continuous Integration workflow testing pure-`.sel` AST symbolic differentiation, procedural texture/skybox weaving, and multi-target GPU shader emission.
- [`files/`](files/) — Pure Selection Calculus procedural fabric specifications ([`files/sel/world_fabric.sel`](files/sel/world_fabric.sel)) and rendered abstract mathematical plates ([`files/images/`](files/images/)).
- [`src/`](src/) — Standalone `.sel` symbolic differentiator (`'[u]`, `'[v]`, `'[x]`, `'[z]`), multi-target GPU/native compiler, and gallery renderer ([`src/scripts/render_abstract_gallery.py`](src/scripts/render_abstract_gallery.py)).
- [`viewer/`](viewer/) — The browser studio: `.sel` compiler, WebGPU and WebGL2 renderers, and PNG/EXR export, in plain JavaScript.
- [`test/`](test/) — Automated analytical derivative, unit-length normal map, skybox, and multi-target shader emission test suite.

## License

MIT.
