import { expect, it, vi, describe } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  applyEdits,
  createSession,
  evalScript,
  inspect,
  lint,
  tx,
  renderPng,
  exportScene,
  exportPart,
  mapNodes,
  SessionPool,
  patchScript,
  scriptDiff,
  locatePart,
  deletePart,
  renamePart,
  setTransform,
  parseParameters,
  setParameter,
  macroDocs,
} from "../packages/engine/src/index";
import { format } from "../packages/shared/src/index";
import {
  Library,
  verifyEntry,
  detectCategory,
} from "../packages/library/src/index";
import Database from "better-sqlite3";
const workerUrl = pathToFileURL(resolve("dist/worker.js"));
const sample =
  'units("mm")\r\n  w = 12.5  # @param w mm 2.5..30 "Width" step=0.5 group="Body"\r\nn = -2\r\nbody = box(w, 8, 3) # body\r\n  | move(0, 1, 2) # offset\r\nnext = body | group("body")\r\n';
describe("editing", () => {
  it("preserves formatting, negative scalar ranges and metadata", () => {
    expect(parseParameters(sample)).toEqual([
      {
        name: "w",
        value: 12.5,
        unit: "mm",
        min: 2.5,
        max: 30,
        label: "Width",
        step: 0.5,
        group: "Body",
      },
      expect.objectContaining({ value: -2, min: -4, max: 0 }),
    ]);
    expect(setParameter(sample, "w", 14)).toBe(sample.replace("12.5", "14"));
    expect(() => setParameter(sample, "w", 1)).toThrow();
    expect(parseParameters('# @param x cm 0..3 "Size"\nx=1.1')[0].label).toBe(
      "Size",
    );
  });
  it("round trips unified changes, checks context and rejects overlapping ranges", () => {
    const b = sample.replace("box", "cyl");
    expect(patchScript(sample, scriptDiff(sample, b))).toBe(b);
    expect(() => patchScript("unrelated", scriptDiff(sample, b))).toThrow();
    expect(
      applyEdits("a\nb\nc", [
        { line: 3, remove: 1, text: "C" },
        { line: 1, remove: 1, text: "A\nB" },
      ]),
    ).toBe("A\nB\nb\nC");
    expect(() =>
      applyEdits("a\nb", [
        { line: 1, remove: 2, text: "" },
        { line: 2, remove: 1, text: "" },
      ]),
    ).toThrow();
  });
  it("resolves top-level transforms, comments and repeated references", () => {
    expect(locatePart(sample, "body").transforms[0].op).toBe("move");
    expect(setTransform(sample, "body", "move", [3, 4, 5])).toBe(
      sample.replace("0, 1, 2", "3, 4, 5"),
    );
    expect(setTransform(sample, "body", "rot", [0, 0, 90])).toContain(
      " | rot(0, 0, 90) # offset",
    );
    expect(renamePart(sample, "body", "plate")).toContain(
      'next = plate | group("body")',
    );
    expect(deletePart(sample, "body")).not.toContain("move(");
    expect(deletePart(sample, "body")).toContain("# offset");
    expect(() => renamePart(sample, "body", "next")).toThrow();
  });
});
it("keeps scalars, rolls back errors and supports transaction history", async () => {
  const s = await createSession({ workerUrl });
  try {
    expect((await evalScript(s, "w=2\na=box(w,2,2)")).ok).toBe(true);
    await tx(s, "checkpoint", "start");
    expect((await evalScript(s, "a=box(w,3,2)")).parts.a.volume).toBeCloseTo(
      12,
    );
    expect((await evalScript(s, "a=boox(2,3,4)")).error).toContain("boox");
    expect((await inspect(s)).parts.a.volume).toBeCloseTo(12);
    await tx(s, "undo");
    expect((await inspect(s)).parts.a.volume).toBeCloseTo(8);
    await evalScript(s, "a=cyl(1,2)");
    await tx(s, "rollback", "start");
    expect((await inspect(s)).parts.a.volume).toBeCloseTo(8);
    expect(Array.isArray((await lint(s)).findings)).toBe(true);
    await tx(s, "reset");
    expect((await inspect(s)).parts).toEqual({});
  } finally {
    s.close();
  }
});
it("exports genuine scene and part bytes and resolves group and instance identities", async () => {
  const s = await createSession({ workerUrl });
  try {
    const o = await evalScript(
      s,
      'units("mm")\nbolt=cyl(2,4) | group("door/pins")\ninst(bolt,at=[(10,0,0),(20,0,0)],group="side")',
    );
    expect(o.ok, o.text).toBe(true);
    const converted = await s.call<Uint8Array>({
      method: "convertInstances",
      unit: "cm",
      format: "obj",
    });
    expect(Buffer.from(converted).toString()).toMatch(/v 2\.200000/);
    const nodes = mapNodes(await exportScene(s, "glb"));
    expect(nodes.map((x) => [x.part, x.group])).toEqual([
      ["bolt", "door/pins"],
      ["bolt", "side"],
      ["bolt", "side"],
    ]);
    for (const f of format.options) {
      const scene = await exportScene(s, f),
        part = await exportPart(s, "bolt", f);
      expect(scene.length, f).toBeGreaterThan(64);
      expect(part.length, f).toBeGreaterThan(64);
      if (f === "gltf")
        expect(
          JSON.parse(Buffer.from(scene).toString()).nodes.length,
        ).toBeGreaterThan(1);
    }
    for (const view of ["quad", "front", "right", "top", "iso"] as const) {
      const png = Buffer.from(
        await renderPng(s, { view, size: 256, transparent: true }),
      );
      expect(png.toString("ascii", 1, 4)).toBe("PNG");
      expect(png[25]).toBe(6);
    }
  } finally {
    s.close();
  }
});
it("bounds bytes and evicts idle and least recently used workers", async () => {
  const pool = new SessionPool(1, 5000, {
    workerUrl,
    maxScriptBytes: 26,
    maxOutputBytes: 2500,
  });
  try {
    const first = await pool.use("x", async (s) => {
      await expect(evalScript(s, "x".repeat(27))).rejects.toThrow("byte limit");
      await evalScript(s, "a=sphere(3)");
      await expect(exportScene(s, "glb")).rejects.toThrow("byte limit");
      return s;
    });
    await pool.use("y", async (s) => inspect(s));
    expect(first.closed).toBe(true);
    pool.evict(Date.now() + 6000);
    expect(pool.size).toBe(0);
  } finally {
    pool.close();
  }
});
it("verifies all seed scripts and every extension in real WASM", async () => {
  const s = await createSession({ workerUrl });
  try {
    const entries = readdirSync("packages/library/entries").map((file) =>
      JSON.parse(readFileSync("packages/library/entries/" + file, "utf8")),
    );
    expect(entries.length).toBeGreaterThanOrEqual(60);
    expect(new Set(entries.map((e) => e.category)).size).toBe(13);
    for (const m of macroDocs.matchAll(/def (\w+)\(/g))
      expect(
        entries.some((e) => e.script.includes(m[1] + "(")),
        m[1],
      ).toBe(true);
    for (const item of entries) {
      const { id, title, category, prompt, tags, notes, script } = item;
      const { verified, png } = await verifyEntry(s, {
        id,
        detail: item.detail,
        title,
        category,
        prompt,
        tags,
        notes,
        script,
      });
      expect(verified, id).toEqual(item);
      const gallery = readFileSync("apps/web/public/objects/" + id + ".webp");
      expect(gallery.toString("ascii", 8, 12), id).toBe("WEBP");
      expect(gallery.readUInt32LE(4) + 8, id).toBe(gallery.length);
      expect(png[25], id).toBe(6);
      expect(
        Buffer.from(png).equals(
          readFileSync("packages/library/" + item.preview),
        ),
        id,
      ).toBe(true);
    }
  } finally {
    s.close();
  }
});
it("indexes FTS5 terms and honors explicit categories", () => {
  const db = new Database(":memory:");
  try {
    const lib = new Library(db, "packages/library");
    expect(detectCategory("a mountain lake")).toBe("landscape");
    expect(lib.retrieve("pipe flange", undefined, 3)[0].id).toBe(
      "six-lug-flange",
    );
    expect(
      lib
        .retrieve('gear OR " *', "landscape", 4)
        .every((e) => e.category === "landscape"),
    ).toBe(true);
  } finally {
    db.close();
  }
});
it("terminates a CPU-bound evaluation and rejects later operations", async () => {
  const s = await createSession({ workerUrl, timeoutMs: 1 });
  try {
    await expect(evalScript(s, "hill=terrain(20,72,6,3)")).rejects.toThrow(
      "timed out",
    );
    expect(s.closed).toBe(true);
    await expect(inspect(s)).rejects.toThrow("closed");
  } finally {
    s.close();
  }
});
it("evicts in lease completion order when the clock ties", async () => {
  const pool = new SessionPool(2, 60000, { workerUrl });
  const time = vi.spyOn(Date, "now").mockReturnValue(1000);
  try {
    const borrow = (key: string) => pool.use(key, async (s) => s);
    const a = await borrow("a"),
      b = await borrow("b");
    expect(await borrow("a")).toBe(a);
    await borrow("c");
    expect(b.closed).toBe(true);
    expect(a.closed).toBe(false);
  } finally {
    time.mockRestore();
    pool.close();
  }
});
