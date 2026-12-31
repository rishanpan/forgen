import { zipSync, strToU8 } from "fflate";
import { prepare, scatter } from "../terrain";
import { weights, moisture, type Terrain } from "../terrain/glb";
import { clamp } from "../terrain/grid";
import { normalAt, terrainTile, metres } from "../terrain/mesh";
import { BinaryScene, png } from "./binary";
import type { Detail } from "../../../shared/src/detail";

export function maps(t: Terrain, n: number) {
  const { p, g } = t,
    height = new Uint16Array(n * n),
    splat0 = new Uint8Array(n * n * 4),
    splat1 = new Uint8Array(n * n * 4),
    normal = new Uint8Array(n * n * 3),
    flow = new Uint8Array(n * n),
    wet = new Uint8Array(n * n),
    water = new Uint16Array(n * n);
  const ratio = (g.n - 1) / (n - 1);
  const range = Math.max(p.height, p.sea);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const k = j * n + i,
        u = i * ratio,
        v = j * ratio,
        m = Math.round(v) * g.n + Math.round(u);
      const z = g.sample(
        (u - (g.n - 1) / 2) * g.cell,
        ((g.n - 1) / 2 - v) * g.cell,
      );
      height[k] = Math.round(65535 * clamp(z / range));
      water[k] = Math.round(65535 * clamp(g.water[m] / range));
      const w = weights(t, m);
      let remaining = 255;
      for (let b = 0; b < 8; b++) {
        const amount =
          b === 7 ? remaining : Math.min(remaining, Math.round(255 * w[b]));
        (b < 4 ? splat0 : splat1)[4 * k + (b % 4)] = amount;
        remaining -= amount;
      }
      const norm = normalAt(g, m);
      for (let c = 0; c < 3; c++)
        normal[3 * k + c] = Math.round(127.5 * (norm[c] + 1));
      flow[k] = Math.round(255 * clamp(g.flow[m] / 12));
      wet[k] = Math.round(255 * moisture(t, m));
    }
  return { height, water, splat0, splat1, normal, flow, wet, range };
}
export function terrainPackage(
  code: string,
  level: Detail,
  units: keyof typeof metres,
  n: number,
) {
  const t = prepare(
    code,
    level,
    () => {
      throw Error("Unexpected asset");
    },
    true,
  ).terrain;
  if (!t) throw Error("Use a landscape directive for terrain export");
  const { g, p } = t,
    scale = metres[units],
    tiles = Math.ceil((g.n - 1) / 191);
  const files: Record<string, Uint8Array> = {};
  const { height, water, splat0, splat1, normal, flow, wet, range } = maps(
    t,
    n,
  );
  files["height.raw"] = new Uint8Array(height.buffer);
  files["height.png"] = png(n, height);
  files["water.png"] = png(n, water);
  files["splat0.png"] = png(n, splat0, 4);
  files["splat1.png"] = png(n, splat1, 4);
  files["normal.png"] = png(n, normal, 3);
  files["flow.png"] = png(n, flow);
  files["moisture.png"] = png(n, wet);
  const counts = [0, 0, 0, 0];
  for (let row = 0; row < tiles; row++)
    for (let col = 0; col < tiles; col++) {
      for (let lod = 0; lod < 4; lod++) {
        const bin = new BinaryScene(),
          name = "tile_" + col + "_" + row + "_LOD" + lod,
          { mesh, water } = terrainTile(t, col, row, lod, scale);
        bin.materials.push({
          doubleSided: true,
          pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.92 },
        });
        bin.add(name, mesh, 0);
        counts[lod] += mesh.index.length / 3;
        if (water) {
          bin.materials.push({
            name: "Water",
            alphaMode: "BLEND",
            doubleSided: true,
            pbrMetallicRoughness: {
              baseColorFactor: [0.052, 0.32, 0.44, 0.66],
              metallicFactor: 0,
              roughnessFactor: 0.18,
            },
          });
          bin.add("water_" + col + "_" + row + "_LOD" + lod, water, 1);
          counts[lod] += water.index.length / 3;
        }
        files["tiles/" + name + ".glb"] = bin.finish({ col, row, lod });
      }
    }
  const instances = scatter(p, g, level).map((v) => ({
    group: v.type,
    x: v.x * scale,
    y: v.z * scale,
    z: -v.y * scale,
    yaw: v.angle,
    scale: v.scale * scale,
  }));
  files["instances.json"] = strToU8(JSON.stringify(instances));
  files["instances.csv"] = strToU8(
    [
      "group,x,y,z,yaw,scale",
      ...instances.map((i) => Object.values(i).join(",")),
    ].join("\n") + "\n",
  );
  files["world.json"] = strToU8(
    JSON.stringify(
      {
        parameters: p,
        units,
        level,
        samples: g.n,
        heightmap: n,
        tiles,
        counts,
        widthMetres: p.size * scale,
        verticalMetres: range * scale,
      },
      null,
      2,
    ),
  );
  files["README.md"] = strToU8(`# Forgen world

The world spans ${p.size * scale} metres on each side. Height 0–65535 spans 0–${range * scale} metres (${(range * scale) / 65535} metres per step). The ${n} × ${n} 16-bit grayscale PNG and unsigned little-endian RAW have north at row zero. Height samples interpolate the ${g.n} × ${g.n} source. GLB and scatter use metres, Y up, X east and Z south with a centered origin. Yaw is degrees about Y. Multiply unit prototypes by the uniform scale. Props and landmarks can be exported separately from the scene.

- Unity. Set Terrain resolution to ${n}, import height.raw as 16-bit Windows byte order, set X/Z size to ${p.size * scale} and Y size to ${range * scale}. Align the southwest corner with the world origin offset. Use linear control textures.
- Unreal. In Landscape import height.png. Choose a supported component layout and resample or crop to its vertex count if required. Use horizontal spacing ${(p.size * scale * 100) / (n - 1)} cm before resampling. Z scale is ${(range * scale * 100) / 512} with a ${range * scale * 50} cm upward offset. Convert foliage to X north, Y east, Z up in cm.
- Godot. Import the selected tile GLBs as scenes at identity. Keep one level per tile and switch by camera distance. Use MultiMesh for repeated groups. Alternatively load the RAW into a height map shape using the stated scale.

Tile names contain column, row and LOD. LOD0 is finest. Boundary skirts cover mixed resolutions. Water surfaces are included. Water PNG uses the height scale and is wet where water exceeds ground. The RGBA layers of splat0 are sand, grass, forest floor and rock. Splat1 contains snow, mud, scree and moss. Import masks as linear data with alpha preserved. Normal RGB encodes world XYZ as 0–1. Flow and moisture are linear masks.
`);
  return zipSync(files, { level: 1, mtime: new Date(2000, 0, 1) });
}
