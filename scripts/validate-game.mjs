import { unzipSync } from "fflate";
import { validateBytes } from "gltf-validator";
import { strict as assert } from "node:assert";
export async function validateGame(bytes, format, limit) {
  const files = format === "zip" ? unzipSync(bytes) : { "model.glb": bytes };
  const meshes = Object.keys(files).filter((path) => path.endsWith(".glb"));
  let counts;
  if (format === "zip") {
    const info = JSON.parse(Buffer.from(files["world.json"]).toString());
    counts = info.counts;
    assert.equal(meshes.length, info.tiles ** 2 * 4);
    for (const name of [
      "README.md",
      "height.raw",
      "height.png",
      "normal.png",
      "water.png",
      "splat0.png",
      "splat1.png",
      "moisture.png",
      "flow.png",
      "instances.json",
      "instances.csv",
    ])
      assert(files[name]?.length, name);
    assert.equal(files["height.png"][24], 16);
    assert.equal(files["height.raw"].length, 2 * info.heightmap ** 2);
  }
  for (const name of meshes) {
    const mesh = files[name];
    const validation = await validateBytes(mesh, {
      maxIssues: 0,
      ignoredIssues: ["UNUSED_OBJECT"],
    });
    assert.equal(
      validation.issues.numErrors,
      0,
      name + " " + JSON.stringify(validation.issues.messages.slice(0, 2)),
    );
    if (format === "glb") {
      const b = Buffer.from(mesh.buffer, mesh.byteOffset, mesh.byteLength);
      const doc = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)));
      assert(doc.nodes.some((node) => node.name.endsWith("_COL")));
      counts = doc.asset.extras.counts;
      for (let i = 0; i < 4; i++) {
        const tris = doc.nodes
          .filter((n) => n.name.endsWith("_LOD" + i))
          .reduce(
            (s, n) =>
              s +
              doc.accessors[doc.meshes[n.mesh].primitives[0].indices].count / 3,
            0,
          );
        assert.equal(tris, counts[i]);
        assert(tris > 0);
      }
      if (limit) assert(counts[0] <= limit);
    }
  }
  assert.equal(counts.length, 4);
  return { counts, validated: meshes.length, errors: 0 };
}
