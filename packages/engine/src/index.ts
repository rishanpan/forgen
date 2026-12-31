import { quality, type Detail } from "../../shared/src/detail";
import type { ScultaUnit, ScultaLintReport } from "sculta-3d";
import type { Observation, Request, Response } from "./runtime";
import { format, partName, view } from "../../shared/src/index";
export * from "./edit";
export * from "./geometry";
export { macroDocs } from "./macros";
export type { Observation };
export interface Options {
  detail?: Detail;
  timeoutMs?: number;
  maxScriptBytes?: number;
  maxOutputBytes?: number;
  workerUrl?: URL;
  strict?: boolean;
  unit?: ScultaUnit;
}
type Port = {
  postMessage: (message: Request) => void;
  terminate: () => unknown;
};
export class Session {
  private seq = 0;
  private pending = new Map<
    number,
    {
      resolve: (v: unknown) => void;
      reject: (e: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  closed = false;
  constructor(
    private worker: Port,
    readonly opts: Options,
  ) {}
  receive = ({ id, value, error, fatal }: Response) => {
    if (fatal) {
      this.close(Error("Geometry engine trapped"));
      return;
    }
    const p = this.pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(id);
    if (error) p.reject(Error(error));
    else p.resolve(value);
  };
  close = (error: Error = Error("Session closed")) => {
    if (this.closed) return;
    this.closed = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(error);
    }
    this.pending.clear();
    this.worker.terminate();
  };
  async call<T>(request: Omit<Request, "id" | "max">): Promise<T> {
    if (this.closed) throw Error("Session closed");
    if (this.pending.size >= 16) throw Error("Session queue full");
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => this.close(Error("Geometry operation timed out")),
        request.method === "init"
          ? 15000
          : (this.opts.timeoutMs ??
              quality[request.detail ?? this.opts.detail ?? "standard"].worker *
                1000),
      );
      this.pending.set(id, { resolve: (v) => resolve(v as T), reject, timer });
      this.worker.postMessage({
        ...request,
        id,
        max: this.opts.maxOutputBytes ?? 100663296,
      });
    });
  }
}
export async function createSession(opts: Options = {}) {
  let s: Session;
  if (typeof window !== "undefined" || typeof process === "undefined") {
    const worker = new Worker(
      opts.workerUrl ?? new URL("./browser.js", import.meta.url),
      { type: "module" },
    );
    s = new Session(worker, opts);
    worker.onmessage = (e) => s.receive(e.data);
    worker.onerror = () => s.close(Error("Geometry worker failed"));
  } else {
    const moduleName = "node:worker_threads";
    const { Worker: NodeWorker } = (await import(
      /* @vite-ignore */ moduleName
    )) as typeof import("node:worker_threads");
    const url =
      opts.workerUrl ??
      (import.meta.url.endsWith(".ts")
        ? new URL("../../../dist/worker.js", import.meta.url)
        : new URL("./worker.js", import.meta.url));
    const worker = new NodeWorker(url, {
      resourceLimits: {
        maxOldGenerationSizeMb: opts.detail === "extreme" ? 384 : 112,
      },
      execArgv: [],
    });
    s = new Session(worker, opts);
    worker
      .on("message", s.receive)
      .on("error", s.close)
      .on("exit", () => s.close());
  }
  try {
    await s.call({ method: "init" });
    return s;
  } catch (e) {
    s.close();
    throw e;
  }
}
export async function evalScript(
  s: Session,
  code: string,
  unit?: ScultaUnit,
  detail: Detail = s.opts.detail ?? "standard",
  budget?: number,
) {
  if (new TextEncoder().encode(code).length > (s.opts.maxScriptBytes ?? 524288))
    throw Error("Script exceeds byte limit");
  return s.call<Observation>({
    method: "eval",
    code,
    detail,
    budget,
    unit: unit ?? s.opts.unit,
    strict: s.opts.strict,
  });
}
export const inspect = (s: Session) =>
  s.call<Observation>({ method: "inspect" });
export const getSpec = (s: Session) => s.call<string>({ method: "spec" });
export const getTopic = (s: Session, tag: string) =>
  s.call<string>({ method: "spec", tag });
export const lint = (s: Session) =>
  s.call<ScultaLintReport>({ method: "lint" });
export const tx = (
  s: Session,
  action: NonNullable<Request["action"]>,
  tag?: string,
) => s.call<string>({ method: "tx", action, tag });
type Format = typeof format._output;
export const exportScene = (s: Session, f: Format) =>
  s.call<Uint8Array>({ method: "export", format: format.parse(f) });
export const exportPart = (s: Session, part: string, f: Format) =>
  s.call<Uint8Array>({
    method: "export",
    format: format.parse(f),
    options: { part: partName.parse(part) },
  });
export async function renderPng(s: Session, options: Request["options"] = {}) {
  const size = options.size ?? 512;
  if (!Number.isInteger(size) || size < 64 || size > 2048)
    throw Error("Invalid render size");
  return s.call<Uint8Array>({
    method: "export",
    format: "png",
    options: { ...options, size, view: view.parse(options.view ?? "quad") },
  });
}
export class SessionPool {
  private slots = new Map<
    string,
    { session: Promise<Session>; busy: boolean; last: number }
  >();
  private clock: ReturnType<typeof setInterval>;
  constructor(
    private cap = 8,
    private idle = 120000,
    private options: Options = {},
  ) {
    if (cap < 1 || idle < 1) throw Error("Invalid pool bounds");
    this.clock = setInterval(() => this.evict(), Math.min(idle, 30000));
    this.clock.unref?.();
  }
  get size() {
    return this.slots.size;
  }
  private drop(key: string) {
    const item = this.slots.get(key);
    this.slots.delete(key);
    void item?.session.then(
      (s) => s.close(),
      () => undefined,
    );
  }
  evict(now = Date.now()) {
    for (const [key, v] of this.slots)
      if (!v.busy && now - v.last >= this.idle) this.drop(key);
  }
  async use<T>(key: string, fn: (s: Session) => Promise<T>) {
    this.evict();
    let item = this.slots.get(key);
    if (item?.busy) throw Error("Geometry session busy");
    if (!item) {
      if (this.size >= this.cap) {
        const oldest = [...this.slots].find(([, v]) => !v.busy);
        if (!oldest) throw Error("Geometry pool busy");
        this.drop(oldest[0]);
      }
      item = {
        session: createSession(this.options),
        busy: false,
        last: Date.now(),
      };
      this.slots.set(key, item);
    }
    item.busy = true;
    let s: Session | undefined;
    try {
      s = await item.session;
      return await fn(s);
    } finally {
      item.last = Date.now();
      item.busy = false;
      if (this.slots.get(key) === item) {
        if (!s || s.closed) this.drop(key);
        else {
          // Completion order breaks ties between releases in the same clock tick.
          this.slots.delete(key);
          this.slots.set(key, item);
        }
      }
    }
  }
  close() {
    clearInterval(this.clock);
    for (const k of this.slots.keys()) this.drop(k);
  }
}

export { HD_ASSETS, HD_ASSET_BY_ID, attributionsForScript, type HdAssetAttribution } from "./hd_manifest";
