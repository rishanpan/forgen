# Third-Party 3D Assets & Materials

All bundled base meshes are verified **CC0 1.0 Universal (Public Domain)** assets. Character and animal bases are high-poly meshes stored gzip-compressed in `packages/engine/src/templates/bundled_meshes.ts` and loaded by key at compile time; Forgen scales, rotates, tints and decimates them per detail level. Nature bases remain quantized in `packages/engine/src/templates/scanned_meshes.ts` and are parametrically deformed, kitbashed and vertex-shaded.

| Forgen Template(s) | Asset Name | Source URL | License | Notes / Disclosures |
|---|---|---|---|---|
| `humanoid_base`, `mannequin` | MakeHuman Base Mesh (`base.obj`) | https://github.com/makehumancommunity/makehuman/blob/master/makehuman/data/3dobjs/base.obj | **CC0 1.0 Universal** (released CC0 Sept 2020; verified in MakeHuman `LICENSE.md` §C and OBJ header) | Hand-modeled anatomical human base mesh; body group isolated at full resolution (26,756 tris, watertight). Male, muscular male, female and child variants use the MakeHuman macro morph targets (also CC0). MakeHuman CC0 skin textures are baked into vertex colours. |
| `humanoid_base` | MakeHuman skin pack skins02, `mindfront_aksel_skin` (Mindfront) | https://static.makehumancommunity.org/assets/assetpacks/skins02.html | **CC0 1.0 Universal** (listed CC0 on the pack page) | Male skin diffuse texture baked to vertex colours. |
| `humanoid_base` | MakeHuman skin pack skins01, `darthfurby_caucasian_female` | https://static.makehumancommunity.org/assets/assetpacks/skins01.html | **CC0 1.0 Universal** (listed CC0 on the pack page) | Female skin diffuse texture baked to vertex colours. |
| `quadruped_horse` | Grab3D Bay Horse | https://grab3d.com/models/animals/horse/ | **CC0 1.0 Universal** (verified on source page and archive `LICENSE.txt`) | Default horse base. AI-assisted creation (Meshy + Blender cleanup per Grab3D disclosure); closed by voxel remesh at ~110k tris, source base-colour texture baked to vertex colours. |
| `quadruped_horse` | Grab3D Arabian Horse | https://grab3d.com/models/animals/arabian-horse/ | **CC0 1.0 Universal** (verified on source page and archive `LICENSE.txt`) | AI-assisted creation (Meshy + Blender cleanup per Grab3D disclosure); closed by voxel remesh at ~110-120k tris, source base-colour texture baked to vertex colours. |
| `quadruped_dog` | Grab3D Golden Retriever | https://grab3d.com/models/animals/golden-retriever/ | **CC0 1.0 Universal** (verified on source page and archive `LICENSE.txt`) | AI-assisted creation (Meshy + Blender cleanup per Grab3D disclosure); closed by voxel remesh at ~110-120k tris, source base-colour texture baked to vertex colours. |
| `bird` | Grab3D Crow | https://grab3d.com/models/animals/crow/ | **CC0 1.0 Universal** (verified on source page and archive `LICENSE.txt`) | AI-assisted creation (Meshy + Blender cleanup per Grab3D disclosure); closed by voxel remesh at ~110-120k tris, source base-colour texture baked to vertex colours. |
| `bird` | Grab3D Owl | https://grab3d.com/models/animals/owl/ | **CC0 1.0 Universal** (verified on source page) | Used for the owl species option. AI-assisted creation per Grab3D disclosure; closed by voxel remesh at ~120k tris, source texture baked to vertex colours. |
| `rock`, `boulder_cluster`, `cliff_face` | Poly Haven Boulder 01 (`boulder_01`) | https://polyhaven.com/a/boulder_01 | **CC0 1.0 Universal** (Poly Haven universal CC0 license) | Photoscanned boulder decimated to 800 / 1,800 / 3,800-tri watertight LODs. |
| `rock`, `boulder_cluster` | Poly Haven Rock 07 (`rock_07`) | https://polyhaven.com/a/rock_07 | **CC0 1.0 Universal** (Poly Haven universal CC0 license) | Photoscanned angular rock decimated to 800 / 1,800 / 3,800-tri watertight LODs. |
| `cliff_face` | Poly Haven Rock Face 01 (`rock_face_01`) | https://polyhaven.com/a/rock_face_01 | **CC0 1.0 Universal** (Poly Haven universal CC0 license) | Photoscanned cliff section remeshed into closed watertight LODs for cliff kitbashing. |
| `cliff_face` | Poly Haven Namaqualand Cliff 01 (`namaqualand_cliff_01`) | https://polyhaven.com/a/namaqualand_cliff_01 | **CC0 1.0 Universal** (Poly Haven universal CC0 license) | Photoscanned escarpment section remeshed into closed watertight LODs for cliff kitbashing. |
| Terrain / Nature PBR Palettes | Poly Haven Nature Ground/Rock/Bark Materials | https://polyhaven.com/textures | **CC0 1.0 Universal** | Biome ground, mineral rock, and moss palettes calibrated from Poly Haven CC0 material references. |

> **Note on commercial reference images**: No commercial meshes or textures are bundled. All bundled geometry is 100% CC0 1.0 Universal.

## Update: textured bundled assets (replaces vertex-colour baking above)

Bundled characters, animals and rocks now keep their source UVs and ship their
texture maps inside the GLB (base colour, plus normal and roughness/occlusion
maps re-attached on export). They are stored as gzip-compressed GLB files in
`packages/engine/assets/bundled/` and simplified per detail level with
UV-preserving simplification. The original meshes are kept, including open
hair, mane, tail and feather cards; they are no longer voxel-remeshed.

| Used by | Asset | Source | License | Notes |
| --- | --- | --- | --- | --- |
| `humanoid_base` | MakeHuman hair `short01`, `short04` | https://static.makehumancommunity.org/assets/assetpacks.html | CC0 1.0 (file header: released CC0 September 2020) | Separate alpha-card hair parts. |
| `humanoid_base`, `mannequin` | MakeHuman eyes `high-poly` (brown eye texture), eyebrows `eyebrow001`, eyelashes `eyelashes01`, teeth `teeth_base` | MakeHuman system assets | CC0 1.0 (file headers) | Brows and lashes use alpha masking. |
| `humanoid_base` male, muscular, child | MakeHuman clothes `namuhekam_male_polo_shirt` (Namuhekam) | MakeHuman asset packs | CC0 (file header) | |
| `humanoid_base` male, muscular | MakeHuman clothes `toigo_wool_pants` (MRT) | MakeHuman asset packs | CC0 (file header) | |
| `humanoid_base` child | MakeHuman clothes `cortu_cargo_pants` (Cortu Johnstone) | MakeHuman asset packs | CC0 (file header) | |
| `humanoid_base` female | MakeHuman clothes `female_casualsuit02` | MakeHuman system assets | CC0 1.0 (file header) | Stylised sports outfit. |
| `humanoid_base` | MakeHuman shoes `shoes05` | MakeHuman system assets | CC0 1.0 (file header) | |
| `humanoid_base` female | MakeHuman skin `toigo_light_skin_female_freckles` (MargaretToigo) | skins01 pack | CC0 (pack metadata) | Diffuse only. |
| `humanoid_base` male | MakeHuman skin `mindfront_aksel_skin` (Mindfront), diffuse + normal | skins02 pack | CC0 (listed CC0 on the pack page) | Shipped as texture maps, not vertex colours. |
| `rock`, `boulder_cluster` | Poly Haven Namaqualand Boulder 02 (`namaqualand_boulder_02`) | https://polyhaven.com/a/namaqualand_boulder_02 | CC0 1.0 | Full-detail scan with diffuse, normal and ARM maps. |
| `cliff_face` | Poly Haven Namaqualand Cliff 02 (`namaqualand_cliff_02`) | https://polyhaven.com/a/namaqualand_cliff_02 | CC0 1.0 | Full-detail scan with maps. |
| `cliff_face` | Poly Haven Mountainside (`mountainside`) | https://polyhaven.com/a/mountainside | CC0 1.0 | Background cliff scan with maps. |

The Grab3D animals and the Poly Haven boulder_01, rock_07 and namaqualand_cliff_01
scans listed above are now bundled at full detail with their texture maps
instead of being remeshed and baked to vertex colours.

visual reference for rock quality.

### Bald Eagle (Default Bird)
- **Perched Bald Eagle** (forgen_eagle.glb) — Source: Mint Free 3D Models (https://mint.gg/free-3d-models/perched-bald-eagle) — License: CC0 1.0 Universal (Public Domain Dedication).

### Vehicles & Aircraft (v0.2.2)

| Forgen Template(s) | Asset Name | Source URL | License | Notes / Disclosures |
|---|---|---|---|---|
| `vehicle(style="front"|"sport"|"mid"|"gt"|"roadster")` | Khronos `CarConcept` (derived from "Free Concept Car 004" by Unity Fan) | https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept | **CC-BY 4.0** (© 2024 Darmstadt Graphics Group GmbH — Eric Chadwick for model and textures) | Bundled as `forgen_car_coupe.glb.gz`. All Khronos and 3D Commerce trademark logos, license plate, steering-wheel emblem, and tire sidewall text were removed prior to bundling; paint material supports dynamic clearcoat recoloring. |
| `vehicle(style="sedan")` | Mint Black Sedan Car | https://mint.gg/free-3d-models/black-sedan-car | **CC0 1.0 Universal** | Bundled as `forgen_car_sedan.glb.gz` with 1K PBR diffuse, ORM, and normal maps. |
| `vehicle(style="suv"|"truck"|"pickup")` | Mint Silver Crossover SUV | https://mint.gg/free-3d-models/silver-crossover-suv | **CC0 1.0 Universal** | Bundled as `forgen_car_suv.glb.gz` with 1K PBR diffuse, ORM, and normal maps. |
| `canyon_flight` | Mint Modern Fighter Jet | https://mint.gg/free-3d-models/modern-fighter-jet | **CC0 1.0 Universal** | Bundled as `forgen_fighter_jet.glb.gz` with 1K PBR diffuse, ORM, and normal maps. |

### Canyon sandstone textures (v0.2.3)

| Forgen Template(s) | Asset Name | Source URL | License | Notes / Disclosures |
|---|---|---|---|---|
| `canyon_flight` walls | Poly Haven `cliff_side` (diffuse, normal, roughness) | https://polyhaven.com/a/cliff_side | **CC0 1.0 Universal** | Triplanar-projected onto the canyon cliff faces on export. |
| `canyon_flight` plateau tops | Poly Haven `sandstone_cracks` (diffuse, normal, roughness) | https://polyhaven.com/a/sandstone_cracks | **CC0 1.0 Universal** | Applied to upward-facing plateau faces; tone matched to `cliff_side`. |

## v0.2.4 HD Asset Library (Cars, Animals, Clothed People)

### HD Vehicles (CC-BY 4.0)
| Asset | Original title | Author | License | Source |
| --- | --- | --- | --- | --- |
| `forgen_hd_car_pickup.glb` (Pickup Truck) | 2022 Toyota Hilux | BHP3D | CC-BY 4.0 | https://sketchfab.com/3d-models/2022-toyota-hilux-82bd37c5065040098fb0b86e07fcb959 |
| `forgen_hd_car_coupe.glb` (Sports Coupe) | BMW M2 g87 [Free] | Black Snow | CC-BY 4.0 | https://sketchfab.com/3d-models/bmw-m2-g87-free-125412579b244790b27b2a7839527c6e |
| `forgen_hd_car_concept.glb` (Concept Supercar) | CarConcept | Eric Chadwick (Darmstadt Graphics Group) for the Khronos Group | CC-BY 4.0 | https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept |
| `forgen_hd_car_sedan.glb` (Luxury Sedan) | Audi A8 Custom 2018 | everhard | CC-BY 4.0 | https://sketchfab.com/3d-models/audi-a8-custom-2018-cd094d03f7684809900a929a9c88c8db |
| `forgen_hd_car_suv.glb` (Compact SUV) | 2019 Skoda Karoq | BHP3D | CC-BY 4.0 | https://sketchfab.com/3d-models/2019-skoda-karoq-7e359874ebe744158eddc37c9da8f487 |
| `forgen_hd_car_mini.glb` (Mini Hatchback) | Mini Cooper S | Car2022 | CC-BY 4.0 | https://sketchfab.com/3d-models/mini-cooper-s-2baca439d2494e02b99596014b49ebd3 |
| `forgen_hd_car_hatchback.glb` (Modern Hatchback) | Tata Altroz 3D model | anjalafghan | CC-BY 4.0 | https://github.com/anjalafghan/tata-altroz-3d |

All vehicle brand badges and license plates were stripped, wheel nodes separated (Wheel_FL/FR/RL/RR), and textures/LODs optimized.

### HD Clothed Characters (MIT License)
| Asset | Author | License | Source |
| --- | --- | --- | --- |
| `forgen_hd_police_officer.glb`, `forgen_hd_female_business.glb`, `forgen_hd_female_casual.glb`, `forgen_hd_female_jacket.glb`, `forgen_hd_male_casual.glb`, `forgen_hd_male_construction.glb`, `forgen_hd_male_suit.glb`, `forgen_hd_male_vest.glb` | Microsoft Corporation (Microsoft Rocketbox Avatar Library; glTF conversion via ch-bas/rocketbox-threejs) | MIT | https://github.com/microsoft/Microsoft-Rocketbox |

### HD Animals (CC0 1.0 Public Domain)
| Asset | Author | License | Source |
| --- | --- | --- | --- |
| Husky, German Shepherd, Labrador (rigged), Golden Retriever (rigged), Arctic Wolf (rigged), Gray Wolf, Red Deer Stag (rigged), Red Fox, Maine Coon Cat (rigged), Bay Horse, Arabian Horse (rigged), Bald Eagle, Crow, Owl | Grab3D | CC0 1.0 | https://grab3d.com/models/animals/ |
| Street Rat (`forgen_hd_street_rat.glb`) | Poly Haven | CC0 1.0 | https://polyhaven.com/a/street_rat |

### Staged Scene Botanical LODs & Ground PBR Materials (CC0 1.0 Public Domain)
| Asset | Author | License | Source |
| --- | --- | --- | --- |
| Fir Sapling Medium (`forgen_tree_fir.glb`), Pine Sapling Small (`forgen_tree_pine.glb`), Island Tree 01 (`forgen_tree_broadleaf.glb`), Shrub 02 (`forgen_shrub_01.glb`), Grass Medium 01 (`forgen_grass_01.glb`) | Poly Haven | CC0 1.0 | https://polyhaven.com/models/nature |
| Snow 02, Aerial Grass Rock, Rocky Trail, Coast Sand 01 (`forgen_tex_{snow,grass,dirt,sand}_{diff,nor}.jpg.gz`) | Poly Haven | CC0 1.0 | https://polyhaven.com/textures |
| Rock030 (`forgen_tex_rock_{diff,nor}.jpg.gz`) | ambientCG | CC0 1.0 | https://ambientcg.com/view?id=Rock030 |
