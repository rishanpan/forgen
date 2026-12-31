# Geometry and source editing

The engine entry point is packages/engine/src/index.ts. Node uses a worker thread per active session. For the static web build, copy dist/engine.js, dist/browser.js, dist/sculta.wasm and dist/NOTICE together. Import the browser module using an ES module URL. Serve the WASM with application/wasm and permit same-origin workers. A custom workerUrl can point to a different asset directory.

Await createSession, then evalScript. Inspect ok before using parts. Observations retain Sculta text, warnings, diff, tags, individual bounding corners and a paired bbox. Syntax errors include the native diagnostic and any fix hint. Sculta keeps scalar state between calls and rolls back invalid geometry. For full replacements reset first. Use tx with checkpoint and rollback plus the same tag for multi-step editing, or undo for a single step. Always close sessions on disposal. A timeout retires the entire worker. Recreate it from the last committed script. An active pool lease cannot be evicted. A busy caller must wait or retry.

## Identity and coordinates

Author geometry Z-up, with metres as the default. Declare units in the script to keep dimensions portable. GLB and glTF use Y up in metres. Map a source point (x, y, z) to (x, z, -y) multiplied by the unit length in metres. Invert that basis for the gizmo. Compose rotations with the basis transform before extracting local Euler angles.

Call mapNodes with the exported GLB bytes. Traverse the active scene by node index. Each mesh node has an original node name and a group formed by joining ancestor names from root to leaf. A source node has Sculta extras. An instance maps to the prototype sharing its mesh index, independent of suffixes or custom display names. Use index for a hit in this GLB, and part plus group for cross-version selection. If the geometry has changed, resolve names again. Editing a prototype changes all its instances. Per-instance positions belong in the inst call. Triangle counts include repeated meshes. Part counts and source dimensions describe named solids.

The export queue converts source-coordinate values for unit-selectable outputs. GLB, glTF and USDZ preserve the engine's native interchange convention. PNG uses view settings. Binary STL conversion scales the baked vertices directly. Other source-unit conversions of small instanced scenes use a strict GLB round trip. For instanced scenes above 200,000 triangles or 32 MB, use native units or binary STL. Interchange coordinates use floating point, so allow for rounding.

## Editing

The leading block accepts numeric literals, comments and unit directives. An annotation can follow a value or precede its assignment. For example, a complete small model is

```text
width = 64  # @param width mm 48..120 "Width" step=1 group="Body"
units("mm")
plate = mounting_plate(width,40,5,6,2)
  | mat("brass", color=(0.83,0.61,0.28), metallic=0.7) | group("base/hardware")
```

setParameter replaces the numeric span only. The slider step is a UI increment. applyEdits uses one-based source lines, a remove count and replacement text. Ranges must be disjoint. An empty string deletes lines. patchScript also accepts one unified file patch. Use scriptDiff for history comparisons.

Use one assignment per statement and a leading vertical bar for continuation lines. locatePart resolves the last assignment. setTransform replaces the last matching transform in the trailing transform chain or appends one. renamePart updates identifier references while preserving strings and comments. deletePart removes the named assignments and keeps comments. Check dependent expressions by re-evaluating before saving.

## Built-in extensions

The macro files are ordinary Sculta-Pipe. Only referenced definitions are prepended. Use macroDocs to list signatures. Heights, radii and positions are in model coordinates. Terrain grids are centered in XY. Keep sample resolution modest and use whole seeds. The seed collection demonstrates all macros in strict mode. Core limits include 200000 faces per part, 512 items per list or boolean batch and 4096 statements per evaluation.

## Terrain and scene directives

Use one landscape statement on its own line. Place leading controls before geometry. The wrapper accepts numeric literals or leading parameter names, evaluates the entire field on one grid and registers shared-border tiles in the worker. Direct file imports, textures, fonts and asset paths are disallowed. Diagnostic lines refer to the original script.

```text
extent = 120 # @param extent m 60..400 "Site width" step=5 group="Terrain"
rise = 18 # @param rise m 5..35 "Relief" step=1 group="Terrain"
seed = 41 # @param seed count 0..10000 "Seed" step=1 group="Terrain"
level = 4 # @param level m 0..10 "Sea level" step=0.25 group="Water"
units("m")
landscape(size=extent,height=rise,seed=seed,shape="island",palette="forest",erosion=0.8,sea=level,scatter=0.6)
platform = box(5,4,0.4,z0=ground(0,0))
```

Shapes include mountains, dunes, coast, island, valley, plateau, canyon, crater, glacial, archipelago and hills. Palettes include alpine, tundra, forest and desert. Octaves range from 1 through 10, lacunarity from 1 through 3 and gain, warp, erosion, scatter and river from 0 through 1. Sea sets the water surface. Lake is the highest spill level eligible for filling. Ground sampling uses centered XY coordinates. A four-entry worker cache keys grids by shape, resolution, erosion and noise inputs. Droplets run for at most 40 steps. The maximum erosion workload is 310,000 droplets and nine thermal passes.

The GLB writer appends normalized vertex colors from elevation, slope, flow and sediment. Software previews and non-GLB formats use Sculta's material support. Use the GLB for the biome palette. Tiling conserves shared elevations. Each solid tile has a base and walls. The [game package](game.md) uses skirted surface meshes instead.

The wrapper supplies a detail scalar from 1 to 4. Use it in segment counts, for example `segs=16*detail`. Macro definitions live in packages/engine/macros. Hardware dimensions must be positive. Keep grooves and ring thicknesses smaller than the enclosing radii and half widths. Furniture dimensions use width, depth and height unless a radius is specified.

For scattered scene items use `props(_prototype,count,x,y,width,depth,radius,z,seed)` after declaring a local prototype. The rectangle is centered at x and y. Supply extra obstacle triples of x, y and radius after the seed to protect occupied zones. Each placed disk excludes subsequent disks. The height offset follows the terrain when present. Dense zones may return fewer than the requested count. The per-call limit is 512.
