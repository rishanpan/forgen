import { runtime, type Request } from "@forgen/engine/runtime";
import wasm from "sculta-3d/sculta.wasm?url";
const ready = runtime(new URL(wasm, self.location.href));
self.onmessage = async (e: MessageEvent<Request>) => {
  try {
    self.postMessage((await ready)(e.data));
  } catch {
    self.postMessage({
      id: e.data.id,
      error: "Could not load the modeling engine.",
    });
  }
};
