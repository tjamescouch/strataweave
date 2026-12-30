# world-fabric

pure mathematical surface, atmospheric, flora, and architectural material equations with symbolic partial-derivative definitions.

## state

- global sea-level datum (`-8.5` m)
- seeded `2.8` km continental heightfield (`terrain_seeded`) and first-order spatial slope definitions (`terrain_dx`, `terrain_dz`)
- wind-coupled three-wave ocean elevation (`water`) and wind-swaying grass blade tip displacements (`grass_sway_x`, `grass_sway_z`)
- periodic domain-warped organic fractional Brownian motion weave (`fbm_weave`) and analytical tangent derivatives (`bump_du`, `bump_dv`)
- equirectangular cloud density field (`sky_cloud_field`), polar aurora ribbon (`sky_aurora_ribbon`), strata color curve (`strata_channel`), and Rayleigh horizon curve (`sky_rayleigh_channel`)
- aperiodic golden-ratio domain-warped silk manifold (`silk_manifold`, `silk_du`, `silk_dv`) and streamfunction caustic potential with symplectic curl and second-order Laplacian (`caustic_psi`, `caustic_curl_x`, `caustic_curl_y`, `caustic_laplacian`)
- five periodic architectural building surfaces (`concrete` `4` m tile, `block` `3.2` m tile, `corrugated` `6` m tile, `plate` `8` m tile, `glass` `13` m tile), each defining height, `u` and `v` gradient binders, and tone or rust fields

## capabilities

- define continuous height, displacement, potential, and color fields as closed-form scalar functions of coordinates, seed, time, and phase
- declare first-order (`'[u]`, `'[v]`, `'[x]`, `'[z]`) and second-order (`'[u] '[u] + '[v] '[v]`) partial derivatives directly on scalar fields without hand-derived derivative formulas
- compose reusable smooth geometric primitives (`spot`, `seam`, `step01`, `grain_u`, `grain_v`, `concrete_mottle`, `concrete_grit`, `concrete_pores`) across materials

## interfaces

exposes:
- named scalar constants and pure parameterized mathematical definitions (`files/sel/world_fabric.sel` and byte-identical `viewer/world_fabric.sel`) consumed by [sel-parser](sel-parser.md) and [symbolic-compiler](symbolic-compiler.md)

## invariants

- `fbm_weave`, the five building surfaces, and their slopes, tones, and rust repeat every `2 * pi` in `u` and in `v` within `1e-9`; largest measured is `2e-11` [partial: the tests check only the five building heights]
- `sky_cloud_field` and `sky_aurora_ribbon` repeat every `2 * pi` in `theta`, so a skybox closes on itself
- the silk and caustic surfaces do not repeat
- every tangent derivative definition (`bump_du`, `bump_dv`, `terrain_dx`, `terrain_dz`, `silk_du`, `silk_dv`, `<surface>_du`, `<surface>_dv`) is declared as a symbolic gradient binder over its corresponding height or manifold function rather than a separate manual formula
- every expression uses only closed-form differentiable arithmetic and elementary functions (`+`, `-`, `*`, `/`, constant numeric powers, `sin`, `cos`, `exp`, `sqrt`)
