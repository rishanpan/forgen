import { prepare, terrainTile } from "@forgen/engine/world";
let world: ReturnType<typeof prepare>["terrain"];
self.onmessage = (e: MessageEvent) => {
  try {
    const { code, id, lod, scale } = e.data;
    if (code) {
      world = prepare(
        code,
        "extreme",
        () => {
          throw Error("World must use terrain controls");
        },
        true,
      ).terrain;
      if (!world) throw Error("Missing terrain");
      self.postMessage({
        size: world.p.size * scale,
        height: world.p.height * scale,
      });
      return;
    }
    if (!world) throw Error("Missing terrain");
    const { mesh, water } = terrainTile(world, id % 8, id >> 3, lod, scale);
    const transfer = [
      mesh.position.buffer,
      mesh.normal!.buffer,
      mesh.color!.buffer,
      mesh.index.buffer,
    ];
    if (water) transfer.push(water.position.buffer, water.index.buffer);
    self.postMessage(
      { mesh, water, id, lod },
      { transfer: transfer as ArrayBuffer[] },
    );
  } catch {
    self.postMessage({ error: true });
  }
};
