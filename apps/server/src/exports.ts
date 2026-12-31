import type { Slots } from "./limits";
import { randomUUID } from "node:crypto";
import {
  quality,
  type exportInput,
  type Job,
  type Metadata,
} from "../../../packages/shared/src/index";
import {
  evalScript,
  tx,
  exportPart,
  exportScene,
  renderPng,
  summarize,
} from "../../../packages/engine/src/index";
import type { Models, Context } from "./models";
import { Problem, missing, type Config } from "./config";
type Input = typeof exportInput._output;
const meters: Record<Metadata["units"], number> = {
  m: 1,
  mm: 0.001,
  cm: 0.01,
  um: 0.000001,
  in: 0.0254,
  ft: 0.3048,
};
export class Exports {
  private tail = Promise.resolve();
  private pending = 0;
  constructor(
    private models: Models,
    private c: Config,
    private slots: Slots,
  ) {}
  drain() {
    return this.tail;
  }
  get(ctx: Context, key: string) {
    const row = this.models.db
      .prepare(
        "SELECT status,format FROM jobs WHERE owner=? AND projectId=? AND id=? AND expires>?",
      )
      .get(ctx.owner, ctx.projectId, key, Date.now()) as
      { status: Job["status"]; format: Input["format"] } | undefined;
    if (!row) missing();
    const job: Job = {
      id: key,
      status: row.status,
      download:
        row.status === "done"
          ? "/api/projects/" + ctx.projectId + "/exports/" + key + "/download"
          : null,
      ...(row.status === "failed"
        ? { error: "Export failed. Check geometry and output limits." }
        : {}),
    };
    return { job, format: row.format };
  }
  submit(ctx: Context, input: Input) {
    if (this.pending >= 24) throw new Problem(429, "Export queue full");
    const db = this.models.db;
    const active = db
      .prepare(
        "SELECT count(*) n FROM jobs WHERE owner=? AND status IN ('queued','running')",
      )
      .get(ctx.owner) as { n: number };
    if (active.n >= this.c.USER_CONCURRENCY)
      throw new Problem(429, "Export limit reached");
    const version = this.models.version(ctx, input.versionId);
    if (
      input.game &&
      input.format === "zip" &&
      !/^\s*landscape\s*\(/m.test(version.script)
    )
      throw new Problem(422, "Terrain packages require a landscape.");
    if (
      input.game &&
      input.format === "glb" &&
      version.metadata.detail === "extreme"
    )
      throw new Problem(422, "Choose the terrain package for Extreme worlds.");
    const key = randomUUID();
    const release = this.slots.acquire(ctx.owner);
    try {
      db.prepare("INSERT INTO jobs VALUES(?,?,?,'queued',?,?)").run(
        key,
        ctx.owner,
        ctx.projectId,
        input.format,
        Date.now() + 3600000 * this.c.EXPORT_HOURS,
      );
    } catch (e) {
      release();
      throw e;
    }
    this.pending++;
    const update = (status: string) =>
      db
        .prepare(
          "UPDATE jobs SET status=? WHERE owner=? AND projectId=? AND id=?",
        )
        .run(status, ctx.owner, ctx.projectId, key).changes;
    this.tail = this.tail.then(async () => {
      try {
        if (!update("running")) return;
        const detail = version.metadata.detail ?? "standard";
        const bytes = input.game
          ? await this.models.worker("game", "extreme", (s) =>
              s.call<Uint8Array>({
                method: "game",
                game: input.game,
                format: input.format,
                detail,
                unit: version.metadata.units,
                ...(input.format === "zip"
                  ? { code: version.script }
                  : { bytes: this.models.geometry(ctx, version) }),
              }),
            )
          : input.format === "glb" && !input.part
            ? this.models.geometry(ctx, version)
            : await this.models.worker("export", detail, async (s) => {
                if (input.format === "zip")
                  throw Error("Missing terrain settings");
                await tx(s, "reset");
                const result = await evalScript(
                  s,
                  version.script,
                  version.metadata.units,
                  detail,
                  quality[detail].tris,
                );
                summarize(result);
                if (input.part && !Object.hasOwn(result.parts, input.part))
                  throw Error("Unknown part");
                if (
                  input.units &&
                  input.units !== version.metadata.units &&
                  !["png", "glb", "gltf", "usdz"].includes(input.format)
                ) {
                  if (!input.part && /\binsts=\d+/.test(result.text)) {
                    return s.call<Uint8Array>({
                      method: "convertInstances",
                      tag: version.metadata.units,
                      unit: input.units,
                      format: input.format,
                    });
                  }
                  const factor =
                    meters[version.metadata.units] / meters[input.units];
                  const names = input.part
                    ? [input.part]
                    : Object.keys(result.parts);
                  const code = [
                    'units("' + input.units + '")',
                    ...names.map(
                      (n) =>
                        n +
                        " = " +
                        n +
                        " | scale(" +
                        [factor, factor, factor].join(",") +
                        ")",
                    ),
                  ].join("\n");
                  summarize(await evalScript(s, code));
                }
                if (input.format === "png")
                  return renderPng(s, {
                    part: input.part,
                    view: input.view,
                    size: input.size,
                    transparent: input.transparent,
                  });
                return input.part
                  ? exportPart(s, input.part, input.format)
                  : exportScene(s, input.format);
              });
        this.models.write(ctx, key, input.format, bytes);
        update("done");
      } catch {
        update("failed");
      } finally {
        this.pending--;
        release();
      }
    });
    return this.get(ctx, key).job;
  }
}
