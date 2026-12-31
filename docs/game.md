# Game assets

## Models

In Export, choose Game asset. A base pivot puts the lowest point on Y = 0 and centers X and Z. The center pivot uses the midpoint of the scene bounds. The GLB uses meters and Y up. Leave Merge by material off to preserve separate part names. Enable it to bake instance transforms and combine geometry by matching material properties.

Choose a 5,000, 20,000 or 100,000 triangle ceiling for LOD0, or Unlimited to keep full geometry. Targets appear before preparation. The dialog reads final counts from the GLB. Inspect these after decimation, particularly for disconnected parts or very small features. Mesh reduction can omit fine details at distance. Existing UVs are retained where supplied. Other meshes use dominant-axis projection. Each uniform base color is baked into an embedded sRGB PNG. Vertex colors remain a separate multiplier.

The GLB's default scene contains LOD0. Load the other scenes separately for LOD1 through LOD3 and COL. Each mesh name ends in its level or `_COL`. Importers that open only the default scene need the other scenes selected explicitly. Bind the simplified collision mesh as non-rendered geometry and choose switch distances for the target game. GLB is the engine interchange path. No FBX exporter is bundled.

## Vehicles

Open Scarlet midship, Cobalt grand tourer, Amber roadster or Short-bed pickup. Each has editable chassis and tire controls. The following example uses meters, X forward and Z up in the source.

```text
wb = 2.72 # @param wb m 2.56..2.88 "Wheelbase" step=0.01 group="Chassis"
track = 1.65 # @param track m 1.57..1.73 "Track width" step=0.01 group="Chassis"
ride = 0.125 # @param ride m 0.1..0.15 "Ride height" step=0.005 group="Chassis"
radius = 0.35 # @param radius m 0.34..0.36 "Tire radius" step=0.005 group="Wheels"
units("m")
vehicle(style="sport",color="red",wheelbase=wb,track=track,ride=ride,radius=radius,spoiler=1)
```

Styles are sport, roadster, gt and truck. Colors are red, blue, gold, silver, black, white and green. Put the vehicle directive on its own line. The wrapper lofts transverse sections, cuts the wheel wells and locates the four hubs from wheelbase, track and tire radius. Named components must fit the envelope and pass a mesh clearance test against their mounting part. Additional named solids must touch the body. Keep vehicle scripts free of independent instance groups.

## Landscapes

Choose Landscape and Extreme for a 1,529 × 1,529 source grid. This gives eight tiles per side, each with 191 intervals. Shared border samples, normals and colors come from the same grid. The viewport begins with the saved solid and switches to streamed meshes with edge skirts. Zoom toward the surface for finer rings. The Edit inspector reads sliders from the leading parameters.

```text
relief = 185 # @param relief m 60..400 "Relief" step=5 group="Terrain"
seed = 17 # @param seed count 0..10000 "Seed" step=1 group="Terrain"
lake = 65 # @param lake m 0..125 "Maximum spill level" step=1 group="Water"
trees = 0.7 # @param trees ratio 0..1 "Tree density" step=0.05 group="Biomes"
units("m")
landscape(size=1600,height=relief,shape="glacial",seed=seed,warp=0.12,erosion=0.8,lake=lake,river=0.7,trees=trees,rocks=0.5,grass=0.8)
```

Use canyon with the desert palette and terraces for stepped rock. Use archipelago with a sea level for island chains. Cliffs accepts 0–1 and terraces accepts 0–48 whole steps. Trees, rocks and grass each take 0–1 density controls. Grass also controls shrubs. Density is filtered by the elevation, slope, flow, water coverage and spacing rules. A priority flood finds the spill levels and catchments. The lake control limits which basins fill. Flow accumulation drives river depth.

## Importing terrain

Export the terrain ZIP for the game world. Print/CAD and the saved Extreme GLB use the closed 192 × 192 preview solid. Custom landmarks can be exported as separate parts. For heightmap workflows select 513, 1025, 2049 or 4097 samples. Larger maps interpolate the source. Choosing a map size does not change mesh density.

- Read world.json for bounds, scale, triangle counts and input parameters. The included README gives Unity, Unreal and Godot settings for that world.
- Use either the 16-bit grayscale PNG or the matching unsigned little-endian RAW. Row zero is north. Map values linearly from zero to verticalMetres.
- Import splat0 and splat1 as linear RGBA data. Their channels are sand, grass, forest floor, rock, snow, mud, scree and moss in order. Preserve alpha. Normal RGB is a world-space vector encoded from −1…1 into 0…1. Flow and moisture are linear masks. Water elevation uses the same scale as height.
- Alternatively load one GLB per tile at identity. LOD0, LOD1, LOD2 and LOD3 use strides 1, 2, 4 and 8 with a shared final edge. Do not display all four at once.
- Use instances.json or instances.csv to place the named vegetation and rock variants. Position is in meters with X east, Y up and Z south. Yaw is degrees around Y. Scale is uniform. Replace prototypes with game-specific meshes.
