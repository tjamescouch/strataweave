# strataweave

procedural differential surfaces, analytical bump normals, architectural weaves, and atmospheric skyboxes authored in selection calculus and lowered to shader and host targets.

## components

- [world-fabric](components/world-fabric.md) - pure mathematical definitions for terrain, waves, weaves, caustics, skies, flora, and building surfaces
- [sel-parser](components/sel-parser.md) - lexical analyzer and pratt parser producing immutable syntax trees from surface definitions
- [symbolic-compiler](components/symbolic-compiler.md) - symbolic partial differentiator and multi-target expression code generator
- [texture-synthesizer](components/texture-synthesizer.md) - biome and architectural map baker producing tileable albedos, heights, unit normals, and skyboxes

## behaviors

- [fabric-lowering](behaviors/fabric-lowering.md) - end-to-end compilation from differential surface source to closed-form target functions
- [surface-synthesis](behaviors/surface-synthesis.md) - baking periodic surface definitions and analytical derivatives into textures and skyboxes

## constraints

see [constraints.md](constraints.md)
