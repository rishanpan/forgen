import type { FastifyReply } from "fastify";
import type { ProgressEvent } from "../../../packages/shared/src/index";
import { Problem, missing } from "./config";
import type { Context } from "./models";

function subscribe(res: FastifyReply, onClose: () => void) {
  res
    .type("text/event-stream")
    .header("Cache-Control", "no-store, no-transform")
    .header("X-Accel-Buffering", "no");
  res.hijack();
  for (const [k, v] of Object.entries(res.getHeaders()))
    if (v !== undefined) res.raw.setHeader(k, v);
  res.raw.writeHead(200);
  res.raw.flushHeaders();
  const beat = setInterval(() => res.raw.write(": keepalive\n\n"), 15000);
  res.raw.once("close", () => {
    clearInterval(beat);
    onClose();
  });
}
class Run {
  readonly controller = new AbortController();
  readonly signal = this.controller.signal;
  private events: string[] = [];
  private listener?: FastifyReply;
  private ended = false;
  private expiry?: ReturnType<typeof setTimeout>;
  constructor(
    private dispose: () => void,
    private replayable: boolean,
  ) {}
  listen(res: FastifyReply, after = 0) {
    this.listener?.raw.end();
    this.listener = res;
    if (!this.ended) clearTimeout(this.expiry);
    subscribe(res, () => {
      if (this.listener !== res) return;
      this.listener = undefined;
      if (!this.ended) {
        if (!this.replayable) this.controller.abort();
        else this.expiry = setTimeout(() => this.controller.abort(), 90000);
      }
    });
    for (const chunk of this.events.slice(after)) res.raw.write(chunk);
    if (this.ended) res.raw.end();
  }
  emit(data: ProgressEvent) {
    if (data.step === "done") data = { ...data, percent: 100, etaSeconds: 0 };
    const chunk =
      "id: " +
      (this.events.length + 1) +
      "\nevent: " +
      data.step.replaceAll(" ", "-") +
      "\ndata: " +
      JSON.stringify(data) +
      "\n\n";
    this.events.push(chunk);
    this.listener?.raw.write(chunk);
  }
  cancel() {
    clearTimeout(this.expiry);
    this.controller.abort();
    this.listener?.raw.end();
    this.dispose();
  }
  finish() {
    this.ended = true;
    clearTimeout(this.expiry);
    this.listener?.raw.end();
    if (this.replayable && !this.signal.aborted) {
      this.expiry = setTimeout(this.dispose, 180000);
      this.expiry.unref();
    } else this.dispose();
  }
}
export class Streams {
  private runs = new Map<string, Run>();
  private key(ctx: Context, id: string) {
    return [ctx.owner, ctx.projectId, id].join("/");
  }
  start(ctx: Context, res: FastifyReply, id?: string) {
    const key = this.key(ctx, id ?? crypto.randomUUID());
    if (this.runs.has(key))
      throw new Problem(409, "This operation already exists");
    if (this.runs.size >= 96)
      throw new Problem(429, "Too many recent operations");
    const run = new Run(() => this.runs.delete(key), !!id);
    this.runs.set(key, run);
    run.listen(res);
    return run;
  }
  stop(ctx: Context, id: string) {
    const run = this.runs.get(this.key(ctx, id)) ?? missing();
    run.emit({ step: "failed", error: "Generation cancelled" });
    run.cancel();
  }
  cancel(ctx: Context) {
    const prefix = this.key(ctx, "");
    for (const [key, run] of this.runs)
      if (key.startsWith(prefix)) run.cancel();
  }
  resume(ctx: Context, id: string, res: FastifyReply, after: number) {
    const run = this.runs.get(this.key(ctx, id)) ?? missing();
    run.listen(res, after);
  }
}
