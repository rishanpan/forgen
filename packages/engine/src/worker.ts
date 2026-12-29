import { parentPort } from "node:worker_threads";
import { runtime, type Request } from "./runtime";
const handle = await runtime(new URL("./sculta.wasm", import.meta.url));
parentPort!.on("message", (request: Request) =>
  parentPort!.postMessage(handle(request)),
);
