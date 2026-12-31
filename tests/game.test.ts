import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { unzipSync } from "fflate";
import {
  createSession,
  evalScript,
  tx,
  exportScene,
  summarize,
} from "../packages/engine/src";
import { exportInput, gameOptions, quality } from "../packages/shared/src";
import { grid, drainage } from "../packages/engine/src/terrain/grid";
import { defaults, scatter } from "../packages/engine/src/terrain";
import { weights } from "../packages/engine/src/terrain/glb";
import { terrainTile } from "../packages/engine/src/terrain/mesh";
import { terrainPackage } from "../packages/engine/src/game/terrain";
import { gameModel } from "../packages/engine/src/game/model";
import { validateGame } from "../scripts/validate-game.mjs";

const world = {
  ...defaults,
  shape: "glacial",
  lake: 9,
  river: 0.65,
  terraces: 6,
  cliffs: 0.3,
};
const source = (name: string) =>
  JSON.parse(readFileSync("packages/library/entries/" + name + ".json", "utf8"))
    .script as string;
const header = (bytes: Uint8Array) => {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString());
};

it("fills a closed lake to its lowest spill, carves downstream and masks foliage", () => {
  const heights = Float64Array.of(
    8,
    8,
    4,
    8,
    8,
    8,
    6,
    3,
    6,
    8,
    8,
    6,
    1,
    6,
    8,
    8,
    6,
    2,
    6,
    8,
    8,
    8,
    8,
    8,
    8,
  );
  const water = drainage(heights, new Float32Array(25), 5, {
    ...world,
    river: 0,
  });
  expect(water[12]).toBe(4);
  const g = grid(world, "high");
  const dry = grid({ ...world, river: 0 }, "high");
  expect(g.z.some((v, i) => v < dry.z[i])).toBe(true);
  expect(g.flow.some((v) => v > 4)).toBe(true);
  for (let k = 0; k < g.z.length; k += 97) {
    const a = weights({ p: world, g }, k);
    expect(a).toHaveLength(8);
    expect(a.every((x) => x >= 0 && x <= 1)).toBe(true);
    expect(a.reduce((s, x) => s + x)).toBeCloseTo(1, 8);
  }
  expect(
    scatter({ ...world, trees: 0, rocks: 0, grass: 0 }, g, "high"),
  ).toHaveLength(0);
  expect(
    scatter({ ...world, trees: 0 }, g, "high").every(
      (p) => !p.type.startsWith("pine"),
    ),
  ).toBe(true);
});
it("closes mixed-resolution rims and keeps the last shared sample at 191", () => {
  expect(quality.extreme.grid).toBe(8 * 191 + 1);
  const t = { g: grid(defaults, "ultra"), p: defaults };
  const full = terrainTile(t, 0, 0, 0);
  let previous = Infinity;
  for (let i = 0; i < 4; i++) {
    const a = terrainTile(t, 0, 0, i),
      b = terrainTile(t, 1, 0, i);
    expect(a.mesh.index.length).toBeLessThan(previous * 0.31);
    previous = a.mesh.index.length;
    for (let j = 0; j < a.h; j++) {
      const left = (j * a.w + a.w - 1) * 3,
        right = j * b.w * 3;
      expect(a.mesh.position.slice(left, left + 3)).toEqual(
        b.mesh.position.slice(right, right + 3),
      );
      const fine = (Math.min(j * 2 ** i, 191) * full.w + 191) * 3;
      expect(a.mesh.position.slice(left, left + 3)).toEqual(
        full.mesh.position.slice(fine, fine + 3),
      );
    }
    const end = a.w * a.h;
    expect(a.mesh.index.length).toBe(
      6 * ((a.w - 1) * (a.h - 1) + a.rim.length),
    );
    for (let j = 0; j < a.rim.length; j += 4) {
      const low = (end + j) * 3,
        high = a.rim[j] * 3;
      expect(a.mesh.position[low]).toBe(a.mesh.position[high]);
      expect(a.mesh.position[low + 2]).toBe(a.mesh.position[high + 2]);
      expect(a.mesh.position[low + 1]).toBeLessThan(0);
    }
  }
});
it("writes 16-bit grayscale heights, little endian RAW, eight normalized layers and valid tiled GLBs", async () => {
  const bytes = terrainPackage(
    'landscape(size=220,height=32,shape="archipelago",sea=12,river=1)',
    "standard",
    "m",
    513,
  );
  const report = await validateGame(bytes, "zip", 0);
  expect(report.validated).toBe(4);
  const files = unzipSync(bytes),
    png = Buffer.from(files["height.png"]),
    raw = Buffer.from(files["height.raw"]);
  expect([
    png.readUInt32BE(16),
    png.readUInt32BE(20),
    png[24],
    png[25],
  ]).toEqual([513, 513, 16, 0]);
  const pixels = (b: Buffer) =>
    inflateSync(b.subarray(41, 41 + b.readUInt32BE(33)));
  const samples = pixels(png),
    a = pixels(Buffer.from(files["splat0.png"])),
    b = pixels(Buffer.from(files["splat1.png"]));
  for (let i = 0; i < 513 ** 2; i += 599) {
    const row = Math.floor(i / 513);
    expect(raw.readUInt16LE(i * 2)).toBe(samples.readUInt16BE(i * 2 + row + 1));
    const base = i * 4 + row + 1;
    expect(
      [0, 1, 2, 3].reduce((s, k) => s + a[base + k] + b[base + k], 0),
    ).toBe(255);
  }
  expect(
    JSON.parse(Buffer.from(files["instances.json"]).toString()).length,
  ).toBeGreaterThan(0);
});
it("builds a closed, grounded Ultra car, rejects detached parts and respects game budgets", async () => {
  const s = await createSession({ detail: "ultra", timeoutMs: 160000 });
  try {
    const code = source("scarlet-midship").replace("vehicle(", "vehicle(procedural=1,");
    const car = await evalScript(s, code, "m", "ultra", 500000);
    const stats = summarize(car);
    expect(stats.tris).toBeGreaterThanOrEqual(150000);
    expect(stats.size[0]).toBeGreaterThan(stats.size[2] * 2);
    for (const side of [
      "front_left",
      "front_right",
      "rear_left",
      "rear_right",
    ]) {
      const tire = car.parts[side + "_tire"];
      expect(tire.bbox_min[2]).toBeCloseTo(0, 5);
      expect(tire.bbox_max[0]).toBeLessThan(car.parts.body.bbox_max[0]);
      for (const id of ["hub", "disc", "spokes", "rim", "caliper"])
        expect(car.parts[side + "_" + id].watertight).toBe(true);
    }
    const glb = await exportScene(s, "glb");
    for (const budget of [5000, 20000, 100000, 0]) {
      const result = await gameModel(
        glb,
        gameOptions.parse({
          budget,
          merge: budget === 20000,
          pivot: budget ? "base" : "center",
        }),
      );
      const report = await validateGame(result, "glb", budget);
      const d = header(result);
      expect(d.scenes).toHaveLength(5);
      expect(d.images.length).toBeGreaterThan(0);
      expect(d.meshes[0].primitives[0].attributes.TEXCOORD_0).toBeDefined();
      expect(
        d.nodes.some((n: { name: string }) => n.name.endsWith("_COL")),
      ).toBe(true);
      expect(report.counts[0]).toBeLessThanOrEqual(budget || stats.tris);
      for (let i = 1; i <= 3; i++)
        expect(report.counts[i] / report.counts[i - 1]).toBeLessThan(0.68);
      if (!budget) expect(report.counts[0]).toBe(stats.tris);
    }
    for (const [extra, msg] of [
      ["sphere(.012) | move(.4,0,1.26)", /Detached/],
      ["box(1,1,1) | move(6,0,0)", /envelope/],
    ] as const) {
      await tx(s, "reset");
      const invalid = await evalScript(
        s,
        code + "\nloose = " + extra,
        "m",
        "draft",
      );
      expect(invalid.ok).toBe(false);
      expect(invalid.text).toMatch(msg);
    }
  } finally {
    s.close();
  }
});
it("rejects invalid game formats, resolutions and budgets at the API boundary", () => {
  for (const input of [
    { format: "zip" },
    { format: "zip", game: { resolution: 8193 } },
    { format: "glb", game: { budget: -1 } },
    { format: "glb", game: {}, part: "wheel" },
    { format: "step", game: {} },
  ])
    expect(exportInput.safeParse(input).success).toBe(false);
});
