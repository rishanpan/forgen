# Changelog

## 0.2.8 — 2027-01-01
- Upgraded 79 of 137 public library models across landscapes, vehicles, boats, nature, characters, props, products, architecture, furniture, interiors, enclosures, and mechanical parts.
- Added the `hd_landscape` staged terrain template and moved all 10 landscape entries onto PBR terrain with scanned cliffs, boulders, water, and vegetation.
- Replaced low-detail entries with bundled HD assets and photorealistic botanical trees (cargo pickup, autumn tree, woodland fox, explorer, and clothed characters) and upgraded speedboats to the ultra-detail deep-V planing hull template.
- Rebuilt parametric generators for flagged props, architecture, furniture, interiors, and mechanical parts with chamfered geometry, realistic metallic/wood/stone PBR finishes, and regenerated all 137 library previews and gallery thumbnails.

## 0.2.7.2 — 2027-01-01
- Upgraded the studio's Clerk integration from @clerk/clerk-react 5.61.3 to @clerk/react 6.22.4, so sign-in and sign-up no longer stop with Clerk's outdated-version notice. The API already used @clerk/backend 3.41.0.
- Allowed Clerk's abuse and fraud protection hosts in the frontend Content-Security-Policy, which Google sign-up needs before it continues to Google.
- The post-deploy smoke check now opens the sign-up page too, starts Continue with Google on the sign-in and sign-up pages, and fails if Clerk shows the outdated-version notice or the browser does not reach Google.

## 0.2.7.1 — 2027-01-01
- Restored the published frontend's API address and Clerk sign-in configuration.
- Added a same-site /api/* proxy to the configured frontend and an alias from /sign-in to /signin.
- Added pre-upload and post-deploy smoke checks to the release process.

## 0.2.7 — 2027-01-01
- Replaced the forest firs and pines with full-tree conifer cutouts baked from CC0 scanned trees, and placed extra tree layers in camera space so more full trees stand inside the view at several depths.
- Softened distant fog and pushed its start farther out in every landscape biome, and reduced the fog tint on distant river water.
- Widened the canyon river and varied its width along its length, with a slightly deeper blue water colour.
- Added emissive glow discs and short flame cones inside both fighter-jet nozzles, attached to the engines.
- Cut two shallow wheel ruts into dirt roads.
- Lowered the pickup so its wheels rest on the road.

## 0.2.6 — 2026-12-31
- Rebuilt the scanned fir, pine and broadleaf trees with alpha-tested, double-sided leaf and needle cards, and stopped mesh simplification from shredding them.
- Replaced the faceted grass clumps with alpha-cutout grass blade cards, scattered densely across the foreground of meadows, mountain roads and forests.
- Removed the detached afterburner cones from the canyon fighter jets.
- Gave the canyon river a dark blue-green water material with low roughness and ripple normals, without grid lines.
- Added HD terrain: a denser foreground mesh with height-map micro-relief, 2K PBR ground textures with normal and roughness maps tiled at about 3 m with anti-tiling and macro variation, slope-based rock tinting, and scattered pebbles and small rocks.
- Server previews now show normal maps, roughness maps and alpha-masked foliage, and repeated scene meshes are exported as GPU instances so scene GLBs stay under 35 MB.
- Reused lint results within a generation and skipped lint for scaffold baselines, so heavy landscape scenes such as the mountain dirt road finish within the standard time limit.
- Kept generated candidates from dropping the staged landscape scene of their template.

## 0.2.5 — 2026-12-31
- Built a staged multi-part landscape scene pipeline (`scene_pipeline.ts`) with per-pass deterministic quality gates and retry:
  - **Pass 1 (Open Terrain)**: large non-slab heightfields (170–220 m extent with fBm/ridged noise, rising horizon ridges, and deep edge skirts so no cut diorama edges are visible), carved layered sandstone canyon walls, winding paved and dirt roads, and real CC0 PBR ground materials (snow, grass, dirt, rock, sand) with world-space UVs and slope/height vertex blending.
  - **Pass 2 (Botanical Vegetation & Props)**: replaced low-poly cone trees with Poly Haven CC0 botanical tree, shrub, and grass LODs (`forgen_tree_fir`, `forgen_tree_pine`, `forgen_tree_broadleaf`, `forgen_shrub_01`, `forgen_grass_01`) plus scanned boulders scattered by slope, elevation, and camera sightline corridor (keeping standard-detail scene GLBs under 25 MB).
  - **Pass 3 (Subjects & Atmospheric Preview)**: grounded HD vehicles, animals, and characters to exact terrain height and road heading with staggered pack formations, hero-scale sunset canyon fighter jets, low 3/4 hero camera framing, atmospheric sky dome with sun halo, and exponential distance fog in server previews.
- Added `meadow_sunset` and `mountain_road` scene biomes and prompt routing for snowy forest packs, canyon drives, canyon jet flights, sunset meadows, and alpine dirt roads.

## 0.2.4.2 — 2026-12-31
- Described vehicles generically throughout the library, routing and documentation, removed brand-based routing aliases, and renamed an existing library entry to `red-front-engine-coupe`.
- Restored original work titles in the credits and exported model attribution for the CC-BY vehicles, and listed the exact HD assets bundled in v0.2.4.

## 0.2.4 — 2026-12-31
- Integrated 30 high-detail redistributable PBR assets (7 CC-BY 4.0 badge-stripped vehicles with separate Wheel_FL/FR/RL/RR nodes, 15 CC0 Grab3D & Poly Haven animals including 6 rigged with animation clips, and 8 MIT Microsoft Rocketbox rigged clothed people) with 1K texture optimization and lazy LRU asset loading.
  - **7 HD Vehicles (CC-BY 4.0)**: pickup truck, sports coupe, concept supercar, luxury sedan, compact SUV, mini hatchback, and five-door hatchback — badge-stripped with separate `Wheel_FL/FR/RL/RR` nodes.
  - **15 HD Animals (CC0)**: Siberian husky, German shepherd, Labrador retriever (rigged with animation clips), golden retriever (rigged with animation clips), Arctic wolf (rigged with animation clips), gray wolf, red deer stag (rigged with animation clips), red fox, Maine Coon cat (rigged with animation clips), bay horse, Arabian horse (rigged with animation clips), bald eagle, crow, owl, and street rat. The first 14 are from Grab3D; the street rat is from Poly Haven.
  - **8 HD Rigged Clothed People (MIT, Microsoft Rocketbox)**: police officer, businesswoman, casual woman, woman in jacket, casual man, construction worker, businessman in suit, and man in vest — with natural standing poses and independent top/bottom clothing tinting.
- Added deterministic on-the-fly customization ops via `hd_vehicle`, `hd_animal`, and `hd_character` directives: per-part paint/trim/wheel/fur/clothing top & bottom colour tinting, skeletal animation clip & humanoid pose baking, wheel scale & ride height tweaks, multi-instance formations (wolf packs, parking lots, convoys), and scene composition (canyon road, snowy forest, meadow, plaza).
- Added 17 curated HD library entries (137 total) and upgraded `vehicle()` styles to use the new HD pickup, sedan, SUV, coupe, mini, and hatchback models.
- Added automatic CC-BY 4.0 / MIT attribution in model metadata (`metadata.attributions`), exported GLB `asset.copyright`, `THIRD_PARTY_ASSETS.md`, and `NOTICE`.

## 0.2.3 — 2026-12-31

### Fixed
- Declared `KHR_texture_transform` on exported bundled models when their materials use it, which removes the white speckles on the coupe roof while keeping the original normal map.
- Kept the scanned materials of the canyon talus boulders and fighter jets in `canyon_flight`, which previously exported as flat grey.

### Changed
- Rebuilt the `canyon_flight` walls with irregular benches, vertical spurs and gullies, occasional overhangs, a talus apron and a broken plateau top, keeping each wall a closed solid.
- Canyon walls now export with triplanar-projected Poly Haven CC0 sandstone PBR maps (albedo, normal, occlusion/roughness); upward-facing plateau faces use a sandstone ground texture.
- Rebuilt the canyon river as a closed water body that follows the meander, with a gently rippled surface and a river-water material with ripple normals.
- Updated the `sunset-run` library entry and preview.

## 0.2.2 — 2026-12-31

### Added
- Bundled realistic PBR vehicle bases (`forgen_car_coupe.glb.gz`, `forgen_car_sedan.glb.gz`, `forgen_car_suv.glb.gz`) with trademark badges/plates stripped and dynamic paint clearcoat recoloring in `vehicle()`, keeping the procedural builder available via `procedural=1`.
- Bundled realistic CC0 fighter jet base (`forgen_fighter_jet.glb.gz`) for `canyon_flight`.
- Pure-TypeScript textured GLB software preview renderer (`packages/engine/src/glb_preview.ts`) so server preview PNGs render embedded GLB textures, glass transparency, and studio lighting instead of untextured clay.

### Changed
- Reworked `canyon_flight` to replace stacked procedural rock discs and tiny jets with continuous sculpted red-sandstone canyon walls, sedimentary strata ledges, Poly Haven talus boulders, and two prominent banking fighter jets with emissive afterburners.

## 0.2.1 — 2026-12-31

### Added
- Deterministic BM25, phrase, and multi-concept prompt router across the 84-template catalog with automatic scaffold injection and parameter inference.
- Geometry and template quality gate rejecting degenerate meshes, flat slabs, z-fighting/coplanar overlaps, and outputs far below a matched template's triangle or part count, with automatic retry and scaffold fallback.
- Unit and integration test coverage for prompt routing, scaffold evaluation, and quality-gate enforcement.

### Changed
- Upgraded the front-engine sports coupe vehicle generator toward the proportions and styling of a low, wide front-engine sports coupe: wider, lower stance, sculpted fender haunches and hood power bulge, exposed fixed twin-projector headlights, front-fender side-cove vents, wraparound fastback hatch glass, integrated rear lip spoiler, quad round taillights, quad center exhausts, and 5-split-spoke wheels.
- Updated template guidance to route people, animals, and rocks to the bundled textured photogrammetry and character scans.

## Unreleased

### 0.2.0 · Realism and rendering

- Added 84 editable templates alongside vehicle and terrain directives. Reworked the front and mid-engine bodies, wheel fit, lights, cabin, trim and paint.
- Smoothed upholstered furniture, added fabric weave, duvet folds and seams, and constrained coupled mechanical and architectural dimensions.
- Added fitted figures, a portrait, animal sculptures and scanned rock surfaces from CC0 sources. Expanded the gallery to 120 verified models.
- Added packed material maps, five local HDR environments, layered lighting and reflections, progressive stills and two camera export paths.
- Added multi-image references, streaming estimates and cancellation in Studio and MCP. Added a configurable critique model and repeatable realism checks.

### 0.2.0 · MCP connections

- Added nine Streamable HTTP tools for projects, generation, edits, parameters, exports, previews and shared usage.
- Added Clerk OAuth discovery, scoped personal tokens, signed 15-minute downloads and account-level audit records.
- Added client setup to Settings and an optional Three.js viewer for compatible hosts.
- Added SDK conformance, account isolation, token lifecycle and sandboxed viewer checks.

### 0.2.0 · Game assets

- Added Extreme landscapes with 64 streamed tiles, four camera-dependent mesh resolutions, erosion, spill lakes, carved rivers and eight biome layers.
- Added terrain ZIP exports with 16-bit heights, material masks, tile meshes, foliage placements and engine import guidance.
- Added a Game asset preset for meter-scale GLBs with selectable pivot, merge and triangle budgets, four detail levels, collision geometry and embedded base colors. Print/CAD retains the original export options.
- Added parametric chassis and bodywork with contact checks, three sports cars and a pickup. The reference gallery now contains 78 models.
- Added eight game evaluation cases, a front-engine sports coupe Ultra case, glTF validation and an Extreme memory workload.

### 0.2.0 · Modeling and accounts

- Added Draft, Standard, High and Ultra generation with cost and time estimates, cancellation and reviewable Add detail proposals.
- Added dimensioned plans, isolated part refinement, finish and visual review, with separate room and engineering guidance.
- Added seeded, eroded terrain with closed tiles, biome colors, water and instanced planting. Added 22 hardware and furniture macros.
- Added 12 reference models, bringing the gallery to 74. Projects open from saved meshes, with lighter viewport geometry when available and full-resolution exports.
- Added five evaluation suites, guarded heavy workers, memory measurements and release checksums.

- Moved sign-in and recovery to Clerk. The API checks bearer tokens, preserves local ownership and links verified primary addresses on first use.
- Added authenticated previews, token refresh on stream reconnection and offline Chromium and WebKit coverage.
- Applied numeric edits to source parameters, expanded ranges and added geometry checks and partial results to Review edit.
- Rendered the brass desk lamp and transparent fallback previews. Added `pnpm render:library` and gallery coverage checks.
- Added configurable site metadata, instance-specific Clerk policy and Netlify badge instructions.

## 0.1.1 · 2026-12-29

- Capped reasoning and added one retry for empty or truncated replies.
- Sent exact Sculta errors, source lines and verified examples to repairs. Added an adjustable brass lamp to the library.
- Unified review responses, stopped repeated edits and kept the best watertight result through failed refinements.
- Switched billing to OpenRouter receipts. Defaults are $1 daily across the service and $0.25 daily or $3 monthly per user.
- Added `pnpm eval:live` for 20 prompts, a configurable systemd Node path and a repeatable build for Node 22.13+ and 24.

## 0.1.0 · 2026-12-29