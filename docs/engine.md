# Geometry and source editing

The engine entry point is packages/engine/src/index.ts. Node uses a worker thread per active session. For the static web build, copy dist/engine.js, dist/browser.js, dist/sculta.wasm and dist/NOTICE together. Import the browser module using an ES module URL. Serve the WASM with application/wasm and permit same-origin workers. A custom workerUrl can point to a different asset directory.

Await createSession, then evalScript. Inspect ok before using parts. Observations retain Sculta text, warnings, diff, tags, individual bounding corners and a paired bbox. Syntax errors include the native diagnostic and any fix hint. Sculta keeps scalar state between calls and rolls back invalid geometry. For full replacements reset first. Use tx with checkpoint and rollback plus the same tag for multi-step editing, or undo for a single step. Always close sessions on disposal. A timeout retires the entire worker. Recreate it from the last committed script. An active pool lease cannot be evicted. A busy caller must wait or retry.

## Identity and coordinates

Author geometry Z-up, with metres as the default. Declare units in the script to keep dimensions portable. GLB and glTF use Y up in metres. Map a source point (x, y, z) to (x, z, -y) multiplied by the unit length in metres. Invert that basis for the gizmo. Compose rotations with the basis transform before extracting local Euler angles.

Call mapNodes with the exported GLB bytes. Traverse the active scene by node index. Each mesh node has an original node name and a group formed by joining ancestor names from root to leaf. A source node has Sculta extras. An instance maps to the prototype sharing its mesh index, independent of suffixes or custom display names. Use index for a hit in this GLB, and part plus group for cross-version selection. If the geometry has changed, resolve names again. Editing a prototype changes all its instances. Per-instance positions belong in the inst call. Aggregate statistics summarize named source solids, without multiplying by instance count.

The export queue converts source-coordinate values for unit-selectable outputs. GLB, glTF and USDZ preserve the engine's native interchange convention. PNG uses view settings. When an instanced scene changes units, a strict GLB round trip in a temporary session converts instance anchors and prototypes together. Interchange coordinates use floating point, so allow for rounding.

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
