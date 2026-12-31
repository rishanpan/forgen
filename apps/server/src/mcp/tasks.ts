import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { readFile } from "node:fs/promises";
import {
  type Detail,
  type Kind,
  type Version,
  type exportInput,
} from "../../../../packages/shared/src";
import { setParameter } from "../../../../packages/engine/src";
import type { Models, Context } from "../models";
import type { Studio } from "../workflow";
import type { Exports } from "../exports";
import type { Meter, Slots } from "../limits";
import type { DB } from "../db";
import { Problem, missing, type Config } from "../config";
import { audit, digest, type Principal } from "./access";
import type { signedLinks } from "./links";
export type Services = {
  db: DB;
  c: Config;
  models: Models;
  jobs: Exports;
  meter: Meter;
  studio: Studio;
  slots: Slots;
  allow: (owner: string) => void;
};
type Run = {
  id: string;
  projectId: string;
  operation: string;
  status: string;
  stage: string;
  versionId: string | null;
  fingerprint: string;
};
type Generation = {
  kind: Kind;
  detail: Detail;
  prompt: string;
  seed?: number;
  requestKey?: string;
};
type Edit = { projectId: string; instruction: string; requestKey?: string };
type Submit = typeof exportInput._output;
export function tasks(s: Services, link: ReturnType<typeof signedLinks>) {
  const { models, db, slots, jobs, c } = s;
  const running = new Map<
    string,
    { abort: AbortController; percent: number; etaSeconds: number }
  >();
  function cancel(p: Principal, id: string) {
    if (!p.scopes.includes("write"))
      throw new Problem(403, "Write permission required.");
    const run = poll(p, id);
    if (run.operation === "export")
      throw new Problem(400, "Only generation and edits can be cancelled.");
    running.get(id)?.abort.abort();
  }
  const active = new Set<Promise<void>>();
  function info(ctx: Context, v: Version) {
    const preview = link(ctx, v.id, "png");
    return {
      projectId: ctx.projectId,
      versionId: v.id,
      name: models.project(ctx).name,
      url: c.WEB_ORIGIN + "/app/p/" + ctx.projectId,
      previewUrl: preview.url,
      expiresAt: preview.expiresAt,
      kind: v.metadata.kind,
      detail: v.metadata.detail,
      units: v.metadata.units,
      parameters: v.metadata.parameters,
      triangles: v.stats.tris,
      stats: v.stats,
      createdAt: v.createdAt,
    };
  }
  function poll(p: Principal, id: string) {
    const run = db
      .prepare("SELECT * FROM mcp_runs WHERE id=? AND owner=?")
      .get(id, p.owner) as Run | undefined;
    if (!run) return missing();
    const ctx = { owner: p.owner, projectId: run.projectId };
    const base = {
      jobId: id,
      projectId: run.projectId,
      operation: run.operation,
      status: run.status,
      stage: run.stage,
      percent: run.status === "done" ? 100 : (running.get(id)?.percent ?? 0),
      etaSeconds: running.get(id)?.etaSeconds ?? 0,
      url: c.WEB_ORIGIN + "/app/p/" + run.projectId,
    };
    if (run.operation === "export") {
      if (!p.scopes.includes("export"))
        throw new Problem(403, "Export permission required.");
      const { job, format } = jobs.get(ctx, id);
      return {
        ...base,
        status: job.status,
        stage: job.status,
        format,
        ...(job.status === "done" ? link(ctx, id, format) : {}),
        error: job.error,
      };
    }
    return run.versionId
      ? { ...base, ...info(ctx, models.version(ctx, run.versionId)) }
      : base;
  }
  function launch(p: Principal, input: Generation | Edit) {
    const { owner } = p;
    const fingerprint = digest(JSON.stringify(input));
    if (input.requestKey) {
      const existing = db
        .prepare(
          "SELECT id,fingerprint FROM mcp_runs WHERE owner=? AND requestKey=?",
        )
        .get(owner, input.requestKey) as Run | undefined;
      if (existing) {
        if (existing.fingerprint !== fingerprint)
          throw new Problem(
            409,
            "Request key already used with different arguments.",
          );
        return poll(p, existing.id);
      }
    }
    const editing = "instruction" in input;
    const previous = editing
      ? models.version({ owner, projectId: input.projectId })
      : undefined;
    const kind = editing ? (previous?.metadata.kind ?? "model") : input.kind;
    const detail = editing
      ? (previous?.metadata.detail ?? "standard")
      : input.detail;
    if (detail === "extreme" && kind !== "landscape")
      throw new Problem(422, "Extreme is available for landscapes only.");
    models.checkLevel(detail);
    const release = slots.acquire(owner);
    try {
      s.allow(owner);
      const id = randomUUID(),
        operation = editing ? "edit" : "generate";
      const projectId = editing
        ? input.projectId
        : models.create(owner, input.prompt.slice(0, 90).trim()).id;
      const ctx = { owner, projectId };
      db.prepare(
        "INSERT INTO mcp_runs VALUES(?,?,?,?, 'running','queued',NULL,?,?,?)",
      ).run(
        id,
        owner,
        projectId,
        operation,
        Date.now(),
        input.requestKey ?? null,
        fingerprint,
      );
      const update = db.prepare(
        "UPDATE mcp_runs SET stage=?,status=?,versionId=? WHERE owner=? AND id=?",
      );
      const seed = editing ? undefined : input.seed;
      const prompt = editing
        ? input.instruction
        : input.prompt +
          (seed !== undefined && kind === "landscape"
            ? "\nUse landscape seed " + seed + "."
            : "");
      const metrics = {
        abort: new AbortController(),
        percent: 0,
        etaSeconds: 0,
      };
      running.set(id, metrics);
      const task = (async () => {
        try {
          const model = await s.studio.run({
            ...ctx,
            kind,
            detail,
            previous,
            prompt,
            seed,
            signal: AbortSignal.any([
              metrics.abort.signal,
              AbortSignal.timeout(930000),
            ]),
            progress: (stage, _, estimate) => {
              Object.assign(metrics, estimate);
              update.run(stage, "running", null, owner, id);
            },
          });
          metrics.abort.signal.throwIfAborted();
          if (previous && model.script === previous.script)
            throw new Problem(422, "No changes");
          const v = models.save(
            ctx,
            previous?.id ?? null,
            model,
            editing ? "ai-edit" : "generate",
            editing ? "MCP edit" : "MCP generation",
            prompt,
          );
          update.run("done", "done", v.id, owner, id);
          audit(db, p, operation, "completed");
        } catch (e) {
          const stage = metrics.abort.signal.aborted
            ? "cancelled"
            : e instanceof Problem && e.status === 429
              ? "budget or rate limit"
              : e instanceof Problem && e.status === 409
                ? "project changed"
                : "failed";
          update.run(stage, "failed", null, owner, id);
          audit(db, p, operation, "failed");
        } finally {
          running.delete(id);
          release();
        }
      })();
      active.add(task);
      void task.then(
        () => active.delete(task),
        () => active.delete(task),
      );
      return poll(p, id);
    } catch (e) {
      release();
      throw e;
    }
  }
  async function change(ctx: Context, parameters: Record<string, number>) {
    return slots.use(ctx.owner, async () => {
      const old = models.version(ctx);
      let script = old.script;
      try {
        for (const [key, value] of Object.entries(parameters))
          script = setParameter(script, key, value);
      } catch {
        throw new Problem(
          422,
          "Unknown or out-of-range parameter. Check get_project for bounds.",
        );
      }
      if (script === old.script) return info(ctx, old);
      const model = await models.evaluate(ctx, { ...old.metadata, script });
      return info(
        ctx,
        models.save(ctx, old.id, model, "manual", "MCP parameters"),
      );
    });
  }
  async function output(
    p: Principal,
    projectId: string,
    input: Submit,
    notify: (message: string) => Promise<void>,
    signal: AbortSignal,
  ) {
    const ctx = { owner: p.owner, projectId };
    const version = models.version(ctx);
    const j = jobs.submit(ctx, { ...input, versionId: version.id });
    db.prepare(
      "INSERT INTO mcp_runs VALUES(?,?,?,'export','running','queued',?,?,NULL,NULL)",
    ).run(j.id, p.owner, projectId, version.id, Date.now());
    const until = Date.now() + 12000;
    let tick = 0;
    while (Date.now() < until) {
      const { job } = jobs.get(ctx, j.id);
      if (job.status === "done" || job.status === "failed") break;
      if (tick++ % 10 === 0) await notify("Export " + job.status);
      await delay(120, undefined, { signal });
    }
    return poll(p, j.id);
  }
  async function render(ctx: Context, input: Submit, signal: AbortSignal) {
    const j = jobs.submit(ctx, { ...input, versionId: models.version(ctx).id });
    for (;;) {
      const { job } = jobs.get(ctx, j.id);
      if (job.status === "failed") throw new Problem(422, "Preview failed.");
      if (job.status === "done") return readFile(models.file(ctx, j.id, "png"));
      await delay(120, undefined, { signal });
    }
  }
  return {
    info,
    poll,
    cancel,
    launch,
    change,
    output,
    render,
    drain: () => Promise.allSettled([...active]),
  };
}
