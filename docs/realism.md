# Realism in Forgen 0.2.0

Use **High** for inspection and **Ultra** for a final export. For the canyon scene, choose the sunset environment. On a software renderer the studio starts in Draft. The quality selector still allows a manual override. The Render panel scrolls within the scene, leaving the desktop inspector available.

## Editable models

A directive is a standalone line. Use one root object or scene per script. Numeric values can refer to leading scalar parameters, enums use double quotes, and booleans use `true` or `false`. Unknown keys, duplicate keys and arbitrary file access are rejected. The server and the browser worker share the registry. Dimensions use each template's declared units.

```text
w = 1.8 # @param w m 1.4..2.2 "Bed width" step=0.01
units("m")
bed(size="custom",width=w,headboardStyle="channel")
```

Examples are independent scripts.

| Subject | Directive | What to inspect |
| --- | --- | --- |
| Front-engine sports car | `vehicle(style="front",color="red")` | Hood, panel lines, wheel fit, lights, mirrors and visible cabin |
| Mid-engine sports car | `vehicle(style="sport",color="red")` | Rear deck, vents, cabin position and brakes |
| Home | `house()` | Framed openings, glass and roof |
| Transmission | `spur_gear(teeth=28)` | Bore, hub and tooth clearance |
| People | `man()`, `woman()`, `portrait()` | Fitted clothing or a portrait bust from sculpting topology |
| Animal sculpture | `sculpted_horse()`, `sculpted_cat()` | Closed sculpture on a plinth |
| Articulated subjects | `humanoid_base()`, `quadruped_dog()`, `quadruped_horse()`, `bird()` | Editable forms and poses |
| Scenery | `scan_rock()`, `scan_cliff()`, `pine_tree()` | Scan relief, talus, branch density and leaf clusters |
| Transport | `fighter_jet()`, `airliner()`, `speedboat()` | Cockpit, engine, landing gear and hull details |
| Diorama | `canyon_flight()` | Two banked jets, emissive nozzles, scanned cliffs and water |

There are 84 registered templates plus the existing vehicle, landscape and modeling macros. `packages/engine/src/templates/index.ts` exposes schemas, defaults, keyword ranking and parameter bounds. Compact variants preserve the earlier gallery forms. The coachwork controls in `vehicle.ts` use one wheelbase and track definition for the shell and axles. Hard validation checks wheel and attachment placement. The shell, seams and trim approximate a sports car. This is an original design with no manufacturer badges. Surface lines approximate panel gaps, without independently opening panels or a CAD fit guarantee.

## Generation and feedback

Drop or paste up to four images on the composer. Remove individual thumbnails before sending. The provider receives the selected images along with the modeling request and the generated review views. Images are references for shape and material decisions. Review calls use `CRITIQUE_MODEL` when configured and otherwise use `LLM_MODEL`. Choose vision-capable models when sending references. The staged template path reviews proportions and the rendered preview. It accepts up to two corrections after rebuilding and comparing the validation score. Freeform scripts retain the existing repair path.

The progress bar streams the stage, percentage and estimated remaining seconds. The estimator starts with detail-level defaults and learns from completed runs in this server process, separately for edits and new models. A stage retry cannot decrease the displayed percentage. Cancel stops pending work. MCP clients poll `get_job` for `percent` and `etaSeconds`, or request cancellation with `cancel: true` and write access.

High-detail jobs share a single queue. The server caches up to four small results per process keyed by owner, project, revision of the template system, script, detail, kind, units, camera and review mode. Saved versions store the GLB and optional lighter viewport geometry. A triangle overrun triggers a lower-detail retry within the existing budget. The application does not require Blender or a server GPU.

## Materials and rendering

The GLB writer keeps authored texture coordinates. For missing UVs it generates a dominant-axis projection and reuses tiled CPU-generated materials. Draft and Standard use 1024-pixel maps. High, Ultra and Extreme use 2048-pixel maps. Local height gradients provide tangent normals, cavity occlusion, wear and roughness variation. The ORM image shares red occlusion, green roughness and blue metalness. Paint, transmissive glass, lights and brushed metal receive material-specific glTF extensions or emissive data. This is a procedural surface bake. It does not use xatlas, a unique non-overlapping UV atlas, or ray-cast global occlusion.

The browser adds displacement, procedural normals, surface conditions, screen-space AO, soft/contact shadows, environment lighting, planar reflections and SSR, particles, haze and rays, bloom, motion blur, and progressive path tracing. High and Ultra enable the layers. Adaptive quality can reduce expensive effects. A still starts on request. Rigid motion tracks object transforms. It does not track individual bones or instances. The engine exports material maps and applicable glTF extensions. Screen-space passes, the atmosphere and particles are viewer effects. Camera video uses WebCodecs with a MediaRecorder fallback where available. Codec and resolution support depend on the browser and hardware.

## CC0 sources

These offline assets require no network access at runtime. The fully clothed figures and portrait use [Blender Studio Human Base Meshes](https://www.blender.org/download/demo-files/) from [bundle 1.2.0](https://download.blender.org/demo/asset-bundles/human-base-meshes/human-base-meshes-bundle-v1.2.0.zip). The garment shells, belt, cap, plinths and eye details are generated locally. These are static character bases. The animal sculptures reproduce the shape of scanned or modeled objects with new finishes. They have no simulated fur. The dog, bird and other poseable templates remain procedural.

[Poly Haven](https://polyhaven.com/license) supplied the following CC0 source models. The build uses shape data, fits scale, closes open faces, simplifies the meshes and assigns Forgen materials.

- [Boulder 01](https://polyhaven.com/a/boulder_01) and [Horse Statue 01](https://polyhaven.com/a/horse_statue_01) by Rico Cilliers
- [Concrete Cat Statue](https://polyhaven.com/a/concrete_cat_statue) by Riley Queen with guidance from Rico Cilliers
- [Rock Face 01](https://polyhaven.com/a/rock_face_01) by Dario Barresi

The 1K HDR environments in `apps/web/public/hdri` come from [Venice Sunset](https://polyhaven.com/a/venice_sunset), [Kloofendal](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky), [Overcast Soil](https://polyhaven.com/a/overcast_soil_puresky), [Studio Small 09](https://polyhaven.com/a/studio_small_09) and [Moonless Golf](https://polyhaven.com/a/moonless_golf). All source assets above use [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

The repo contains the processed meshes in `packages/engine/src/templates/bases.json`. Each value is a zlib-compressed, base64-encoded OBJ. Only keys from this table can be registered in WASM. To rebuild the table, unpack the Blender bundle under `sources/human`. Save each Poly Haven 1K glTF as `sources/scans/ID/ID.gltf` with its companion buffers and textures in the locations referenced by the glTF. From the repo root run the following with Blender 4.3.2 and Python 3.12. These are offline asset preparation tools only.

```sh
blender -b -t 3 -P scripts/prepare-sculpts.py -- sources
python -m pip install numpy scipy scikit-image fast-simplification trimesh manifold3d networkx
python scripts/seal-sculpts.py
pnpm verify
```

## Review and benchmarking

```sh
pnpm lint
pnpm typecheck
pnpm test
pnpm test:e2e
pnpm evaluate --offline --suite realism
blender -b -t 4 -P scripts/render-review.py -- reports/realism/red-front-engine-coupe.glb
```

The offline suite uses fixed model responses and real compilation, rendering and export. It saves the GLBs and PNGs in `reports/realism`. The JSON report awards 20 points each for a closed mesh, a rendered PNG, exposed controls, material maps and triangle budget compliance. The 150,000-triangle goal is reported separately. Scores do not represent perception, price or a live provider success rate.

For an explicitly funded comparison, configure the provider key and reservation rates and run `pnpm build`, then `node --env-file-if-exists=.env scripts/benchmark-realism.mjs --live --budget 0.24 --suite realism --limit 1`. The example shares the budget across six generation and critique combinations. Repeat with a suitable budget and each desired suite. Inspect completed cases, unpriced calls, actual provider charges and paired renders before changing the default. The package keeps 1214 as the generation default pending a live comparison.
