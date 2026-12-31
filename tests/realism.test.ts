import { it, expect } from "vitest";
import {
  createSession,
  tx,
  evalScript,
  exportScene,
  summarize,
} from "../packages/engine/src";
import { templateGuide } from "../packages/engine/src/templates/directives";
import { RunClock } from "../apps/server/src/progress";
import { generate, edit } from "../packages/shared/src";
import { validateBytes } from "gltf-validator";
it("recalibrates stage times from completed work and never moves backwards", () => {
  const c = new RunClock("high", true, 0);
  const first = c.enter("checking", 2300);
  expect(c.sample(4000).percent).toBeGreaterThanOrEqual(first.percent);
  expect(c.enter("planning", 6000).percent).toBeGreaterThanOrEqual(
    first.percent,
  );
  expect(c.enter("done", 10000)).toEqual({ percent: 100, etaSeconds: 0 });
  const next = new RunClock("high", true, 0);
  expect(next.enter("checking", 2300).etaSeconds).toBe(8);
  expect(next.sample(80000).percent).toBeLessThan(100);
});
it("bounds reference count on both generation and edits", () => {
  const images = Array(4).fill("data:image/png;base64,YQ==");
  expect(
    generate.safeParse({ prompt: "Read the references", images }).success,
  ).toBe(true);
  expect(
    edit.safeParse({ instruction: "Change the handle", images }).success,
  ).toBe(true);
  expect(
    generate.safeParse({
      prompt: "Read the references",
      images: [...images, ...images],
    }).success,
  ).toBe(false);
});
it("expands parameter references into strictly validated templates", async () => {
  const s = await createSession({ timeoutMs: 90000 });
  try {
    expect(templateGuide("spur gear")).toContain("teeth=");
    for (const code of [
      'n = 28 # @param n count 16..48 "Tooth count" step=1\nspur_gear(teeth=n)',
      "spur_gear(teeth=8,module=0.5,boreDiameter=112,hubDiameter=108)",
      "flange(outerDiameter=80,boreDiameter=210,raisedFaceDiameter=30,boltCircleDiameter=66,boltHoleDiameter=38)",
      "shaft(totalLength=60,leftStepLength=75,rightStepLength=75,shoulderLength=54)",
      "interior_room(crownSize=0.22,openFront=false)",
      "bridge(spanLength=22,deckElevation=3,deckThickness=4,pierWidth=8,archRise=22)",
      'bed(headboardStyle="button",size="twin",pillowCount=4)',
      "enclosure()",
    ]) {
      await tx(s, "reset");
      const o = await evalScript(s, code, undefined, "high", 250000);
      expect(o.ok, code + " " + o.error).toBe(true);
      expect(summarize(o).watertight).toBe(true);
    }
    for (const code of [
      "house(bogus=2)",
      "house(width=1,width=4)",
      'bed(size="xl")',
      "tree(size=NaN)",
      "house()\ntower()",
    ]) {
      await tx(s, "reset");
      expect((await evalScript(s, code)).ok).toBe(false);
    }
  } finally {
    s.close();
  }
});
it("retains packed ORM, normal maps and lighting extensions in the real GLB", async () => {
  const s = await createSession({ timeoutMs: 90000 });
  try {
    for (const code of ["bed()", "fighter_jet()"]) {
      await tx(s, "reset");
      summarize(await evalScript(s, code, "m", "high"));
      const bytes = Buffer.from(await exportScene(s, "glb"));
      const size = bytes.readUInt32LE(12),
        doc = JSON.parse(bytes.toString("utf8", 20, 20 + size));
      const check = await validateBytes(bytes, { maxIssues: 10 });
      expect(
        check.issues.numErrors,
        JSON.stringify(check.issues.messages.slice(0, 2)),
      ).toBe(0);
      for (const m of doc.materials) {
        expect(m.normalTexture.index).toBeGreaterThanOrEqual(0);
        expect(m.occlusionTexture.index).toEqual(
          m.pbrMetallicRoughness.metallicRoughnessTexture.index,
        );
        const view =
          doc.images[doc.textures[m.normalTexture.index].source].bufferView;
        expect(
          bytes.readUInt32BE(28 + size + doc.bufferViews[view].byteOffset + 16),
        ).toBe(2048);
      }
      if (code === "fighter_jet()")
        expect(doc.extensionsUsed).toContain("KHR_materials_transmission");
    }
  } finally {
    s.close();
  }
});
