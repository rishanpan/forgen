// Auto-generated from Vibe HD asset packs (CC-BY 4.0, CC0 1.0, MIT).
// See THIRD_PARTY_ASSETS.md and NOTICE for full credits.

export type HdAssetKind = "car" | "animal" | "human";

export interface HdAssetAttribution {
  id: string;
  title: string;
  author: string;
  license: string;
  source: string;
}

export interface HdAssetEntry extends HdAssetAttribution {
  originalTitle?: string;
  vibeId: string;
  file: string;
  kind: HdAssetKind;
  aliases: readonly string[];
  triangles: number;
  rigged: boolean;
  animations: readonly string[];
  size: readonly [number, number, number];
  roles: {
    paint: readonly string[];
    trim: readonly string[];
    wheel: readonly string[];
    fur: readonly string[];
    top: readonly string[];
    bottom: readonly string[];
  };
}

export const HD_ASSETS: readonly HdAssetEntry[] = [
  {
    "id": "hd_car_pickup",
    "vibeId": "car_pickup_truck",
    "file": "forgen_hd_car_pickup.glb",
    "kind": "car",
    "title": "HD Pickup Truck",
    "aliases": [
      "pickup",
      "pickup truck",
      "truck",
      "4x4 truck",
      "offroad truck",
      "utility truck",
      "work truck"
    ],
    "originalTitle": "2022 Toyota Hilux",
    "license": "CC-BY-4.0",
    "author": "BHP3D",
    "source": "https://sketchfab.com/3d-models/2022-toyota-hilux-82bd37c5065040098fb0b86e07fcb959",
    "triangles": 173422,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [
        "bundled_hd_car_pickup_paint_8",
        "bundled_hd_car_pickup_paint_9"
      ],
      "trim": [
        "bundled_hd_car_pickup_trim_10",
        "bundled_hd_car_pickup_trim_12"
      ],
      "wheel": [
        "bundled_hd_car_pickup_wheel_0",
        "bundled_hd_car_pickup_wheel_1",
        "bundled_hd_car_pickup_wheel_2",
        "bundled_hd_car_pickup_wheel_3",
        "bundled_hd_car_pickup_wheel_4",
        "bundled_hd_car_pickup_wheel_5"
      ],
      "fur": [],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_car_coupe",
    "vibeId": "car_sports_coupe",
    "file": "forgen_hd_car_coupe.glb",
    "kind": "car",
    "title": "HD Sports Coupe",
    "aliases": [
      "sports coupe",
      "coupe",
      "sports car",
      "sport coupe",
      "fast car",
      "performance coupe"
    ],
    "originalTitle": "BMW M2 g87 [Free]",
    "license": "CC-BY-4.0",
    "author": "Black Snow",
    "source": "https://sketchfab.com/3d-models/bmw-m2-g87-free-125412579b244790b27b2a7839527c6e",
    "triangles": 155587,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [
        "bundled_hd_car_coupe_paint_9",
        "bundled_hd_car_coupe_paint_23"
      ],
      "trim": [
        "bundled_hd_car_coupe_trim_5",
        "bundled_hd_car_coupe_trim_6",
        "bundled_hd_car_coupe_trim_20",
        "bundled_hd_car_coupe_trim_21"
      ],
      "wheel": [
        "bundled_hd_car_coupe_wheel_0",
        "bundled_hd_car_coupe_wheel_1",
        "bundled_hd_car_coupe_wheel_83",
        "bundled_hd_car_coupe_wheel_84",
        "bundled_hd_car_coupe_wheel_85"
      ],
      "fur": [],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_car_concept",
    "vibeId": "car_concept_sports_coupe",
    "file": "forgen_hd_car_concept.glb",
    "kind": "car",
    "title": "HD Concept Supercar",
    "aliases": [
      "concept car",
      "supercar",
      "hypercar",
      "roadster",
      "exotic car"
    ],
    "originalTitle": "CarConcept",
    "license": "CC-BY-4.0",
    "author": "Eric Chadwick (Darmstadt Graphics Group) for the Khronos Group",
    "source": "https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept",
    "triangles": 213347,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [
        "bundled_hd_car_concept_paint_11",
        "bundled_hd_car_concept_paint_22",
        "bundled_hd_car_concept_paint_23"
      ],
      "trim": [
        "bundled_hd_car_concept_trim_10",
        "bundled_hd_car_concept_trim_24",
        "bundled_hd_car_concept_trim_25"
      ],
      "wheel": [
        "bundled_hd_car_concept_wheel_17",
        "bundled_hd_car_concept_wheel_20",
        "bundled_hd_car_concept_wheel_21"
      ],
      "fur": [],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_car_sedan",
    "vibeId": "car_luxury_sedan",
    "file": "forgen_hd_car_sedan.glb",
    "kind": "car",
    "title": "HD Luxury Sedan",
    "aliases": [
      "sedan",
      "luxury sedan",
      "saloon",
      "executive car",
      "four door car",
      "family car"
    ],
    "originalTitle": "Audi A8 Custom 2018",
    "license": "CC-BY-4.0",
    "author": "everhard",
    "source": "https://sketchfab.com/3d-models/audi-a8-custom-2018-cd094d03f7684809900a929a9c88c8db",
    "triangles": 149916,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [
        "bundled_hd_car_sedan_paint_3"
      ],
      "trim": [
        "bundled_hd_car_sedan_trim_19"
      ],
      "wheel": [
        "bundled_hd_car_sedan_wheel_4",
        "bundled_hd_car_sedan_wheel_5",
        "bundled_hd_car_sedan_wheel_7",
        "bundled_hd_car_sedan_wheel_10",
        "bundled_hd_car_sedan_wheel_15",
        "bundled_hd_car_sedan_wheel_16",
        "bundled_hd_car_sedan_wheel_17",
        "bundled_hd_car_sedan_wheel_18",
        "bundled_hd_car_sedan_wheel_22",
        "bundled_hd_car_sedan_wheel_23",
        "bundled_hd_car_sedan_wheel_24",
        "bundled_hd_car_sedan_wheel_27"
      ],
      "fur": [],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_car_suv",
    "vibeId": "car_compact_suv",
    "file": "forgen_hd_car_suv.glb",
    "kind": "car",
    "title": "HD Compact SUV",
    "aliases": [
      "suv",
      "compact suv",
      "crossover",
      "4x4",
      "offroad suv",
      "off-road vehicle"
    ],
    "originalTitle": "2019 Skoda Karoq",
    "license": "CC-BY-4.0",
    "author": "BHP3D",
    "source": "https://sketchfab.com/3d-models/2019-skoda-karoq-7e359874ebe744158eddc37c9da8f487",
    "triangles": 184454,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [
        "bundled_hd_car_suv_paint_1"
      ],
      "trim": [
        "bundled_hd_car_suv_trim_3"
      ],
      "wheel": [
        "bundled_hd_car_suv_wheel_2",
        "bundled_hd_car_suv_wheel_12",
        "bundled_hd_car_suv_wheel_13",
        "bundled_hd_car_suv_wheel_14",
        "bundled_hd_car_suv_wheel_15",
        "bundled_hd_car_suv_wheel_16"
      ],
      "fur": [],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_car_mini",
    "vibeId": "car_mini_hatchback",
    "file": "forgen_hd_car_mini.glb",
    "kind": "car",
    "title": "HD Mini Hatchback",
    "aliases": [
      "mini",
      "compact car",
      "city car",
      "small car",
      "rally hatch",
      "mini hatchback"
    ],
    "originalTitle": "Mini Cooper S",
    "license": "CC-BY-4.0",
    "author": "Car2022",
    "source": "https://sketchfab.com/3d-models/mini-cooper-s-2baca439d2494e02b99596014b49ebd3",
    "triangles": 142972,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [
        "bundled_hd_car_mini_paint_9"
      ],
      "trim": [
        "bundled_hd_car_mini_trim_0",
        "bundled_hd_car_mini_trim_2",
        "bundled_hd_car_mini_trim_10"
      ],
      "wheel": [
        "bundled_hd_car_mini_wheel_6",
        "bundled_hd_car_mini_wheel_11",
        "bundled_hd_car_mini_wheel_14",
        "bundled_hd_car_mini_wheel_16",
        "bundled_hd_car_mini_wheel_17",
        "bundled_hd_car_mini_wheel_33"
      ],
      "fur": [],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_car_hatchback",
    "vibeId": "car_hatchback",
    "file": "forgen_hd_car_hatchback.glb",
    "kind": "car",
    "title": "HD Modern Hatchback",
    "aliases": [
      "hatchback",
      "hatch",
      "five door",
      "subcompact",
      "commuter car"
    ],
    "originalTitle": "Tata Altroz 3D model",
    "license": "CC-BY-4.0",
    "author": "anjalafghan",
    "source": "https://github.com/anjalafghan/tata-altroz-3d",
    "triangles": 50256,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [
        "bundled_hd_car_hatchback_paint_0"
      ],
      "trim": [
        "bundled_hd_car_hatchback_trim_3",
        "bundled_hd_car_hatchback_trim_4",
        "bundled_hd_car_hatchback_trim_8",
        "bundled_hd_car_hatchback_trim_17"
      ],
      "wheel": [
        "bundled_hd_car_hatchback_wheel_21",
        "bundled_hd_car_hatchback_wheel_44",
        "bundled_hd_car_hatchback_wheel_45",
        "bundled_hd_car_hatchback_wheel_46"
      ],
      "fur": [],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_husky",
    "vibeId": "animal_husky",
    "file": "forgen_hd_husky.glb",
    "kind": "animal",
    "title": "HD Siberian Husky",
    "aliases": [
      "husky",
      "siberian husky",
      "sled dog",
      "arctic dog"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/husky-dog/",
    "triangles": 56000,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_husky_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_german_shepherd",
    "vibeId": "animal_german_shepherd",
    "file": "forgen_hd_german_shepherd.glb",
    "kind": "animal",
    "title": "HD German Shepherd",
    "aliases": [
      "german shepherd",
      "shepherd",
      "police dog",
      "guard dog",
      "alsatian"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/german-shepherd/",
    "triangles": 56000,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_german_shepherd_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_labrador",
    "vibeId": "animal_labrador",
    "file": "forgen_hd_labrador.glb",
    "kind": "animal",
    "title": "HD Labrador Retriever",
    "aliases": [
      "labrador",
      "labrador retriever",
      "lab",
      "retriever"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/labrador-retriever-rigged/",
    "triangles": 89998,
    "rigged": true,
    "animations": [
      "eat",
      "idle",
      "run",
      "wag-tail",
      "walk"
    ],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_labrador_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_golden_retriever",
    "vibeId": "animal_golden_retriever",
    "file": "forgen_hd_golden_retriever.glb",
    "kind": "animal",
    "title": "HD Golden Retriever",
    "aliases": [
      "golden retriever",
      "dog",
      "puppy",
      "pet dog",
      "hound"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/golden-retriever-rigged/",
    "triangles": 89990,
    "rigged": true,
    "animations": [
      "eat",
      "idle",
      "run",
      "sit",
      "walk"
    ],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_golden_retriever_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_arctic_wolf",
    "vibeId": "animal_arctic_wolf",
    "file": "forgen_hd_arctic_wolf.glb",
    "kind": "animal",
    "title": "HD Arctic Wolf",
    "aliases": [
      "arctic wolf",
      "white wolf",
      "snow wolf",
      "wolf",
      "wolves",
      "wolf pack"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/arctic-wolf-rigged/",
    "triangles": 90000,
    "rigged": true,
    "animations": [
      "death",
      "howl",
      "idle",
      "run",
      "walk"
    ],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_arctic_wolf_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_gray_wolf",
    "vibeId": "animal_gray_wolf",
    "file": "forgen_hd_gray_wolf.glb",
    "kind": "animal",
    "title": "HD Gray Wolf",
    "aliases": [
      "gray wolf",
      "grey wolf",
      "timber wolf",
      "wild wolf"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/wolf/",
    "triangles": 31404,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_gray_wolf_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_red_deer_stag",
    "vibeId": "animal_red_deer_stag",
    "file": "forgen_hd_red_deer_stag.glb",
    "kind": "animal",
    "title": "HD Red Deer Stag",
    "aliases": [
      "stag",
      "deer",
      "red deer",
      "buck",
      "elk",
      "antlered deer",
      "forest deer"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/red-deer-stag-rigged/",
    "triangles": 90000,
    "rigged": true,
    "animations": [
      "idle",
      "jump",
      "look-around",
      "run",
      "walk"
    ],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_red_deer_stag_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_red_fox",
    "vibeId": "animal_red_fox",
    "file": "forgen_hd_red_fox.glb",
    "kind": "animal",
    "title": "HD Red Fox",
    "aliases": [
      "fox",
      "red fox",
      "woodland fox",
      "wild fox"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/fox/",
    "triangles": 55988,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_red_fox_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_maine_coon_cat",
    "vibeId": "animal_maine_coon_cat",
    "file": "forgen_hd_maine_coon_cat.glb",
    "kind": "animal",
    "title": "HD Maine Coon Cat",
    "aliases": [
      "cat",
      "maine coon",
      "house cat",
      "kitten",
      "feline",
      "tabby cat"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/maine-coon-cat-rigged/",
    "triangles": 105674,
    "rigged": true,
    "animations": [
      "act-cute",
      "idle",
      "run",
      "sleep",
      "walk"
    ],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_maine_coon_cat_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_bay_horse",
    "vibeId": "animal_bay_horse",
    "file": "forgen_hd_bay_horse.glb",
    "kind": "animal",
    "title": "HD Bay Horse",
    "aliases": [
      "bay horse",
      "horse",
      "stallion",
      "mare",
      "equine",
      "warhorse"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/horse/",
    "triangles": 51176,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_bay_horse_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_arabian_horse",
    "vibeId": "animal_arabian_horse",
    "file": "forgen_hd_arabian_horse.glb",
    "kind": "animal",
    "title": "HD Arabian Horse",
    "aliases": [
      "arabian horse",
      "white horse",
      "grey horse",
      "galloping horse",
      "riding horse"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/arabian-horse-rigged/",
    "triangles": 89998,
    "rigged": true,
    "animations": [
      "canter",
      "idle",
      "jump",
      "run",
      "walk"
    ],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_arabian_horse_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_bald_eagle",
    "vibeId": "animal_bald_eagle",
    "file": "forgen_hd_bald_eagle.glb",
    "kind": "animal",
    "title": "HD Bald Eagle",
    "aliases": [
      "eagle",
      "bald eagle",
      "hawk",
      "falcon",
      "raptor",
      "bird of prey"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/eagle/",
    "triangles": 56000,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_bald_eagle_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_crow",
    "vibeId": "animal_crow",
    "file": "forgen_hd_crow.glb",
    "kind": "animal",
    "title": "HD Crow",
    "aliases": [
      "crow",
      "raven",
      "blackbird",
      "corvid"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/crow/",
    "triangles": 56000,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_crow_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_owl",
    "vibeId": "animal_owl",
    "file": "forgen_hd_owl.glb",
    "kind": "animal",
    "title": "HD Owl",
    "aliases": [
      "owl",
      "barn owl",
      "horned owl",
      "night bird"
    ],
    "license": "CC0-1.0",
    "author": "Grab3D",
    "source": "https://grab3d.com/models/animals/owl/",
    "triangles": 55988,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_owl_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_street_rat",
    "vibeId": "animal_street_rat",
    "file": "forgen_hd_street_rat.glb",
    "kind": "animal",
    "title": "HD Street Rat",
    "aliases": [
      "rat",
      "street rat",
      "mouse",
      "rodent"
    ],
    "license": "CC0-1.0",
    "author": "Poly Haven",
    "source": "https://polyhaven.com/a/street_rat",
    "triangles": 57216,
    "rigged": false,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [
        "bundled_hd_street_rat_fur_0"
      ],
      "top": [],
      "bottom": []
    }
  },
  {
    "id": "hd_police_officer",
    "vibeId": "character_hd_police_officer",
    "file": "forgen_hd_police_officer.glb",
    "kind": "human",
    "title": "HD Police Officer",
    "aliases": [
      "police officer",
      "police",
      "cop",
      "officer",
      "law enforcement",
      "security guard",
      "policeman"
    ],
    "license": "MIT",
    "author": "Microsoft (Microsoft Rocketbox)",
    "source": "https://github.com/microsoft/Microsoft-Rocketbox",
    "triangles": 8687,
    "rigged": true,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [],
      "top": [
        "bundled_hd_police_officer_top"
      ],
      "bottom": [
        "bundled_hd_police_officer_bottom"
      ]
    }
  },
  {
    "id": "hd_female_business",
    "vibeId": "character_hd_female_business",
    "file": "forgen_hd_female_business.glb",
    "kind": "human",
    "title": "HD Businesswoman",
    "aliases": [
      "businesswoman",
      "business woman",
      "executive woman",
      "office woman",
      "professional woman",
      "corporate woman"
    ],
    "license": "MIT",
    "author": "Microsoft (Microsoft Rocketbox)",
    "source": "https://github.com/microsoft/Microsoft-Rocketbox",
    "triangles": 8640,
    "rigged": true,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [],
      "top": [
        "bundled_hd_female_business_top"
      ],
      "bottom": [
        "bundled_hd_female_business_bottom"
      ]
    }
  },
  {
    "id": "hd_female_casual",
    "vibeId": "character_hd_female_casual",
    "file": "forgen_hd_female_casual.glb",
    "kind": "human",
    "title": "HD Casual Woman",
    "aliases": [
      "woman",
      "female",
      "casual woman",
      "lady",
      "girl",
      "person female"
    ],
    "license": "MIT",
    "author": "Microsoft (Microsoft Rocketbox)",
    "source": "https://github.com/microsoft/Microsoft-Rocketbox",
    "triangles": 8732,
    "rigged": true,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [],
      "top": [
        "bundled_hd_female_casual_top"
      ],
      "bottom": [
        "bundled_hd_female_casual_bottom"
      ]
    }
  },
  {
    "id": "hd_female_jacket",
    "vibeId": "character_hd_female_jacket",
    "file": "forgen_hd_female_jacket.glb",
    "kind": "human",
    "title": "HD Woman in Jacket",
    "aliases": [
      "woman in jacket",
      "jacket woman",
      "explorer woman",
      "urban woman"
    ],
    "license": "MIT",
    "author": "Microsoft (Microsoft Rocketbox)",
    "source": "https://github.com/microsoft/Microsoft-Rocketbox",
    "triangles": 8308,
    "rigged": true,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [],
      "top": [
        "bundled_hd_female_jacket_top"
      ],
      "bottom": [
        "bundled_hd_female_jacket_bottom"
      ]
    }
  },
  {
    "id": "hd_male_casual",
    "vibeId": "character_hd_male_casual",
    "file": "forgen_hd_male_casual.glb",
    "kind": "human",
    "title": "HD Casual Man",
    "aliases": [
      "man",
      "male",
      "casual man",
      "guy",
      "person",
      "human",
      "pedestrian"
    ],
    "license": "MIT",
    "author": "Microsoft (Microsoft Rocketbox)",
    "source": "https://github.com/microsoft/Microsoft-Rocketbox",
    "triangles": 7440,
    "rigged": true,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [],
      "top": [
        "bundled_hd_male_casual_top"
      ],
      "bottom": [
        "bundled_hd_male_casual_bottom"
      ]
    }
  },
  {
    "id": "hd_male_construction",
    "vibeId": "character_hd_male_construction",
    "file": "forgen_hd_male_construction.glb",
    "kind": "human",
    "title": "HD Construction Worker",
    "aliases": [
      "construction worker",
      "worker",
      "builder",
      "engineer",
      "hard hat",
      "technician",
      "mechanic"
    ],
    "license": "MIT",
    "author": "Microsoft (Microsoft Rocketbox)",
    "source": "https://github.com/microsoft/Microsoft-Rocketbox",
    "triangles": 10260,
    "rigged": true,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [],
      "top": [
        "bundled_hd_male_construction_top"
      ],
      "bottom": [
        "bundled_hd_male_construction_bottom"
      ]
    }
  },
  {
    "id": "hd_male_suit",
    "vibeId": "character_hd_male_suit",
    "file": "forgen_hd_male_suit.glb",
    "kind": "human",
    "title": "HD Businessman in Suit",
    "aliases": [
      "businessman",
      "business man",
      "man in suit",
      "suit",
      "executive",
      "office man",
      "agent"
    ],
    "license": "MIT",
    "author": "Microsoft (Microsoft Rocketbox)",
    "source": "https://github.com/microsoft/Microsoft-Rocketbox",
    "triangles": 7448,
    "rigged": true,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [],
      "top": [
        "bundled_hd_male_suit_top"
      ],
      "bottom": [
        "bundled_hd_male_suit_bottom"
      ]
    }
  },
  {
    "id": "hd_male_vest",
    "vibeId": "character_hd_male_vest",
    "file": "forgen_hd_male_vest.glb",
    "kind": "human",
    "title": "HD Man in Vest",
    "aliases": [
      "man in vest",
      "vest",
      "casual worker",
      "outdoorsman",
      "hiker"
    ],
    "license": "MIT",
    "author": "Microsoft (Microsoft Rocketbox)",
    "source": "https://github.com/microsoft/Microsoft-Rocketbox",
    "triangles": 7426,
    "rigged": true,
    "animations": [],
    "size": [
      1,
      1,
      1
    ],
    "roles": {
      "paint": [],
      "trim": [],
      "wheel": [],
      "fur": [],
      "top": [
        "bundled_hd_male_vest_top"
      ],
      "bottom": [
        "bundled_hd_male_vest_bottom"
      ]
    }
  }
] as const;

export const HD_ASSET_BY_ID: ReadonlyMap<string, HdAssetEntry> = new Map(
  HD_ASSETS.map((a) => [a.id, a]),
);

export const HD_ASSET_BY_FILE: ReadonlyMap<string, HdAssetEntry> = new Map(
  HD_ASSETS.map((a) => [a.file, a]),
);

export function attributionsForScript(script: string): HdAssetAttribution[] {
  const found = new Map<string, HdAssetAttribution>();
  const add = (a: HdAssetEntry | undefined) => {
    if (!a) return;
    found.set(a.id, {
      id: a.id,
      title: a.originalTitle ?? a.title,
      author: a.author,
      license: a.license,
      source: a.source,
    });
  };
  for (const a of HD_ASSETS) {
    if (script.includes(a.file)) add(a);
  }
  const vh = /(?:^|[^a-zA-Z0-9_])hd_vehicle\s*\(([^)]*)\)/.exec(script);
  if (vh) {
    const m = /model\s*=\s*"([^"]+)"/.exec(vh[1]);
    add(HD_ASSET_BY_ID.get("hd_car_" + (m ? m[1] : "pickup")));
  }
  const an = /(?:^|[^a-zA-Z0-9_])hd_animal\s*\(([^)]*)\)/.exec(script);
  if (an) {
    const m = /species\s*=\s*"([^"]+)"/.exec(an[1]);
    add(HD_ASSET_BY_ID.get("hd_" + (m ? m[1] : "husky")));
  }
  const ch = /(?:^|[^a-zA-Z0-9_])hd_character\s*\(([^)]*)\)/.exec(script);
  if (ch) {
    const m = /character\s*=\s*"([^"]+)"/.exec(ch[1]);
    add(HD_ASSET_BY_ID.get("hd_" + (m ? m[1] : "police_officer")));
  }
  const legV = /(?:^|[^a-zA-Z0-9_])vehicle\s*\(([^)]*)\)/.exec(script);
  if (legV) {
    const m = /style\s*=\s*"([^"]+)"/.exec(legV[1]);
    const st = m?.[1];
    if (st === "truck" || st === "pickup") add(HD_ASSET_BY_ID.get("hd_car_pickup"));
    else if (st === "sedan") add(HD_ASSET_BY_ID.get("hd_car_sedan"));
    else if (st === "suv") add(HD_ASSET_BY_ID.get("hd_car_suv"));
    else if (st === "coupe") add(HD_ASSET_BY_ID.get("hd_car_coupe"));
    else if (st === "mini") add(HD_ASSET_BY_ID.get("hd_car_mini"));
    else if (st === "hatchback") add(HD_ASSET_BY_ID.get("hd_car_hatchback"));
  }
  return [...found.values()];
}
