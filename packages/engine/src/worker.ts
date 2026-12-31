import { finishScene } from "./game/finish";
import { parentPort } from "node:worker_threads";
import { runtime, type Request } from "./runtime";
import { gameModel } from "./game/model";
import { terrainPackage } from "./game/terrain";
const handle = await runtime(new URL("./sculta.wasm", import.meta.url));
let detail: NonNullable<Request["detail"]> = "standard";
parentPort!.on("message", async (r: Request) => {
  if (r.method !== "game") {
    const result = await handle(r);
    if (r.method === "eval" && (result.value as { ok?: boolean })?.ok)
      detail = r.detail ?? "standard";
    if (
      r.method === "export" &&
      r.format === "glb" &&
      result.value instanceof Uint8Array
    ) {
      try {
        const bytes = finishScene(result.value, detail);
        if (bytes.length > r.max)
          throw Error("Geometry output exceeds byte limit");
        return parentPort!.postMessage({ id: r.id, value: bytes });
      } catch (e) {
        return parentPort!.postMessage({
          id: r.id,
          error: (e as Error).message,
        });
      }
    }
    return parentPort!.postMessage(result);
  }
  try {
    const result =
      r.format === "zip"
        ? terrainPackage(r.code!, r.detail!, r.unit!, r.game!.resolution)
        : await gameModel(r.bytes!, r.game!);
    if (result.length > 512 * 1024 * 1024)
      throw Error("Package exceeds 512 MiB");
    const value =
      result.byteOffset === 0 && result.byteLength === result.buffer.byteLength
        ? result
        : new Uint8Array(result);
    parentPort!.postMessage({ id: r.id, value }, [value.buffer as ArrayBuffer]);
  } catch (e) {
    parentPort!.postMessage({ id: r.id, error: (e as Error).message });
  }
});
