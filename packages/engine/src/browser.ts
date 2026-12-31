import { runtime, type Request } from "./runtime";
// Register immediately. A message can arrive while the WASM module is loading.
const ready = runtime(new URL("./sculta.wasm", import.meta.url));
self.onmessage = async (event: MessageEvent<Request>) => {
  try {
    self.postMessage(await (await ready)(event.data));
  } catch {
    self.postMessage({
      id: event.data.id,
      error: "Geometry worker could not load Sculta",
    });
  }
};
