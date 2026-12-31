import { it, expect } from "vitest";
import { grid, tiles } from "../packages/engine/src/terrain/grid";
import { defaults, prepare, scatter } from "../packages/engine/src/terrain";
import { header, triangles } from "../packages/engine/src/terrain/glb";
import {
  createSession,
  evalScript,
  tx,
  summarize,
} from "../packages/engine/src/index";
import { quality } from "../packages/shared/src/index";
import { evaluate } from "../apps/server/src/models";

it("recomputes seeded grids after eviction, bounds erosion and shares seam samples", () => {
  const g = grid(defaults, "high"),
    t = [...tiles(g)];
  expect(t).toHaveLength(4);
  expect(t[0].rows.map((row) => row.split(" ").at(-1))).toEqual(
    t[1].rows.map((row) => row.split(" ")[0]),
  );
  expect(t[0].rows.at(-1)).toEqual(t[2].rows[0]);
  expect(g.thermal).toBeLessThanOrEqual(quality.high.thermal);
  expect(g.droplets).toBeLessThanOrEqual(quality.high.droplets);
  expect(g.z.every((z) => Number.isFinite(z) && z >= 0)).toBe(true);
  expect(g.flow.some((x) => x > 0) && g.sediment.some((x) => x > 0)).toBe(true);
  for (let seed = 11; seed < 17; seed++) grid({ ...defaults, seed }, "draft");
  const again = grid(defaults, "high");
  expect(again).not.toBe(g);
  expect(Buffer.from(again.z.buffer)).toEqual(Buffer.from(g.z.buffer));
  const points = scatter(defaults, g, "high");
  expect(points.length).toBeGreaterThan(10);
  expect(points.length).toBeLessThanOrEqual(quality.high.instances);
  for (const [i, p] of points.entries()) {
    expect(p.z).toBeCloseTo(g.sample(p.x, p.y), 6);
    expect(
      points
        .slice(i + 1)
        .every(
          (b) => Math.hypot(b.x - p.x, b.y - p.y) >= defaults.size * 0.028,
        ),
    ).toBe(true);
  }
});
it("restricts file paths to assets supplied by the wrapper", () => {
  for (const code of [
    "load",
    "load_scene",
    "load_solid",
    "import",
    "include",
    "load_json",
    "load_csv",
    "heightfield",
  ]
    .map((f) => f + ' ( "data" )')
    .concat([
      'text3d("X",font=f)',
      'mat("red",texture="a")',
      'mat("red",emissive_texture=t)',
      "heightfield(grid=name)",
      "heightfield(name)",
      'load(\n"data")',
    ])) {
    expect(() =>
      prepare(code, "draft", () => {
        throw Error("Unexpected registration");
      }),
    ).toThrow(/asset access/);
  }
});
it("keeps full closed tiles and vertex colors on export, generates lighter viewport geometry and restores source lines", async () => {
  const s = await createSession({ detail: "high" });
  try {
    const script =
      'extent = 100\nlandscape(size=extent,seed=17,shape="island",sea=4,scatter=0.4)';
    const m = await evaluate(s, { script, kind: "landscape", detail: "high" });
    expect(m.stats.watertight).toBe(true);
    expect(
      Object.keys(m.metadata.inspection!.parts).filter((x) =>
        x.startsWith("land_"),
      ),
    ).toHaveLength(4);
    expect(triangles(m.glb)).toBe(m.stats.tris);
    expect(triangles(m.lod!)).toBeLessThan(m.stats.tris);
    expect(
      header(m.glb)
        .doc.meshes.filter((x) => x.name.startsWith("land_"))
        .every((x) => x.primitives[0].attributes.COLOR_0 !== undefined),
    ).toBe(true);
    await tx(s, "reset");
    const bad = await evalScript(
      s,
      script + "\nfail=unknown_shape(1)",
      "m",
      "draft",
    );
    expect(bad.text).toContain("line 3");
  } finally {
    s.close();
  }
});
it("includes instances in the scene budget, scales segments and rejects irreducible geometry", async () => {
  const s = await createSession();
  try {
    const o = await evalScript(s, "wheel=cyl(1,2,segs=120)", "m", "high", 160);
    expect(summarize(o).tris).toBeLessThanOrEqual(160);
    await tx(s, "reset");
    const x = await evalScript(
      s,
      'b=box(1,1,1)\ninst(b,at=[(i,0,0) for i in range(10)],name="row")',
      "m",
      "standard",
      100,
    );
    expect(x.ok).toBe(false);
    expect(x.text).toMatch(/exceeds/);
  } finally {
    s.close();
  }
});
it("scales hardware and furniture solids across resolutions", async () => {
  const s = await createSession();
  try {
    for (const call of "bolt(2,10) hex_nut(2,3) rivet(2,4) screw_head(3,2) panel_groove(30,20,1) vent_slots(6,3,2) knurled_band(12,4) rib_array(5,3,1) hinge(2,12) handle(24,10,3) trim_ring(12,1) table(1.4,0.8,0.75) chair(0.5,0.5,0.92) sofa(2,0.9,0.85) shelves(1.2,0.4,2) bed(1.6,2,1) lamp(0.25,1.5) plant(0.2,0.85) rug(2,3,0.02) cabinet(1,0.5,1) window_frame(1.5,0.1,1.2) door(0.9,0.06,2.1)".split(
      " ",
    )) {
      for (const [level, scale] of [
        ["draft", 0.7],
        ["ultra", 1.5],
      ] as const) {
        const source = call.replace(/[0-9]+(?:\.[0-9]+)?/g, (n, index) =>
          index === call.indexOf("(") + 1 &&
          /^(vent_slots|rib_array)/.test(call)
            ? n
            : String(+n * scale),
        );
        const result = await evalScript(s, "item=" + source, "m", level);
        expect(result.ok, source + result.text.slice(0, 180)).toBe(true);
        expect(summarize(result).watertight).toBe(true);
        await tx(s, "reset");
      }
    }
  } finally {
    s.close();
  }
});
