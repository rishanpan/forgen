import { attributionsForScript } from "../../../packages/engine/src/index";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
  readdirSync,
  existsSync,
} from "node:fs";
import { type DB } from "./db";
import { Problem, missing, type Config } from "./config";
import {
  levels,
  quality,
  type Detail,
  type Project,
  type Version,
  type Metadata,
  unit,
  id,
  script as scriptSchema,
  type Proposal,
  slug,
} from "../../../packages/shared/src/index";
import {
  createSession,
  SessionPool,
  tx,
  evalScript,
  summarize,
  renderPng,
  exportScene,
  parseParameters,
  scriptDiff,
  lint,
  type Session,
} from "../../../packages/engine/src/index";
export type Model = {
  script: string;
  metadata: Metadata;
  stats: Version["stats"];
  glb: Uint8Array;
  lod?: Uint8Array;
  preview: Uint8Array;
  findings: string[];
  reviewImage?: Uint8Array;
  checks?: Proposal["checks"];
};
export type Draft = Pick<Model, "script"> & {
  camera?: Metadata["camera"];
  detail?: Detail;
  kind?: Metadata["kind"];
  units?: Metadata["units"];
};
const lintCache = new Map<string, Awaited<ReturnType<typeof lint>>>();
export async function evaluate(
  s: Session,
  draft: Draft,
  quad: boolean | "validate" | "close" = false,
  skipLint = false,
): Promise<Model> {
  const script = scriptSchema.parse(draft.script);
  await tx(s, "reset");
  const detail = draft.detail ?? "standard",
    kind = draft.kind ?? "model";
  if (
    detail === "extreme" &&
    (kind !== "landscape" || !/^\s*landscape\s*\(/m.test(script))
  )
    throw new Problem(422, "Extreme requires a landscape directive.");
  const hdBundled = /\b(?:hd_vehicle|hd_animal|hd_character|hd_landscape|canyon_flight)\s*\(/.test(script);
  const triBudget = hdBundled ? Math.max(quality[detail].tris, 2200000) : quality[detail].tris;
  const o = await evalScript(
    s,
    script,
    draft.units ?? "m",
    detail,
    triBudget,
  );
  if (!o.ok) throw new Problem(422, quad ? o.text : o.text.slice(0, 4096));
  let stats, parameters;
  try {
    stats = summarize(o);
    parameters = parseParameters(script);
  } catch (e) {
    throw new Problem(422, (e as Error).message);
  }
  const units = unit.parse(o.text.match(/\bunit=(\w+)/)?.[1] ?? "m");
  const metadata: Metadata = {
    parameters,
    units,
    camera: draft.camera ?? null,
    detail,
    kind,
  };
  // Dense staged landscapes (alpha grass cards overlapping) can take minutes to lint,
  // and one generation lints the same script several times. Reuse the last report.
  const lintKey = detail + "\u0000" + script;
  let report = skipLint ? { findings: [], warnings: [] } as unknown as Awaited<ReturnType<typeof lint>> : lintCache.get(lintKey);
  if (!report) {
    report = await lint(s);
    if (lintCache.size >= 6) lintCache.delete(lintCache.keys().next().value!);
    lintCache.set(lintKey, report);
  }
  metadata.inspection = {
    parts: Object.fromEntries(
      Object.entries(o.parts).map(
        ([
          name,
          {
            watertight,
            faces,
            volume,
            size,
            boundary_edges,
            non_manifold_edges,
          },
        ]) => [
          name,
          {
            watertight,
            faces,
            volume,
            size,
            boundary_edges,
            non_manifold_edges,
          },
        ],
      ),
    ),
    warnings: o.warnings,
    report: {
      findings: report.findings.map(({ part, message, severity }) => ({
        part,
        message,
        severity,
      })),
    },
  };
  const findings = report.findings
    .slice(0, 24)
    .map((f) => f.code + " " + f.part + ": " + f.message);
  const validation = quad === "validate";
  const reviewImage =
    quad && !validation
      ? await renderPng(s, {
          part:
            quad === "close"
              ? Object.keys(o.parts).sort(
                  (a, b) => o.parts[b].tris - o.parts[a].tris,
                )[0]
              : undefined,
          view: quad === "close" ? "iso" : "quad",
          size: quad === "close" ? 1280 : 640,
          transparent: false,
        })
      : undefined;
  const preview = validation
    ? new Uint8Array()
    : (reviewImage ??
      (await renderPng(s, { view: "iso", transparent: true, size: 768 })));
  const glb = validation ? new Uint8Array() : await exportScene(s, "glb");
  let lod: Uint8Array | undefined;
  if (!quad && detail !== "extreme" && stats.tris > 40000) {
    await tx(s, "reset");
    const light = await evalScript(
      s,
      script,
      units,
      "draft",
      Math.floor(stats.tris * 0.78),
    );
    if (light.ok && summarize(light).tris < stats.tris) {
      lod = await exportScene(s, "glb");
      metadata.lod = true;
    }
  }
  const attrs = attributionsForScript(script);
  if (attrs.length > 0) metadata.attributions = attrs;
  return { script, metadata, stats, glb, lod, preview, reviewImage, findings };
}
export type Context = { owner: string; projectId: string };
type Stored = Omit<Version, "metadata" | "stats"> & {
  metadata: string;
  stats: string;
};
export class Models {
  readonly root: string;
  constructor(
    readonly db: DB,
    readonly pool: SessionPool,
    private c: Config,
  ) {
    this.root = join(c.DATA_DIR, "assets");
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
  }
  file({ owner, projectId }: Context, key: string, ext: string) {
    if (!/^[a-z0-9]+$/.test(ext)) throw Error("Invalid file extension");
    return join(
      this.root,
      id.parse(owner),
      id.parse(projectId),
      id.parse(key) + "." + ext,
    );
  }
  write(ctx: Context, key: string, ext: string, bytes: Uint8Array) {
    this.project(ctx);
    mkdirSync(join(this.root, ctx.owner, ctx.projectId), {
      recursive: true,
      mode: 0o700,
    });
    writeFileSync(this.file(ctx, key, ext), bytes, { flag: "wx", mode: 0o600 });
  }
  project(ctx: Context): Project {
    return (
      (this.db
        .prepare(
          "SELECT id,name,head,createdAt FROM projects WHERE owner=? AND id=?",
        )
        .get(ctx.owner, ctx.projectId) as Project) ?? missing()
    );
  }
  create(owner: string, name: string) {
    const projectId = randomUUID();
    this.db
      .prepare("INSERT INTO projects VALUES(?,?,?,NULL,?)")
      .run(projectId, owner, name, Date.now());
    return this.project({ owner, projectId });
  }
  remove(ctx: Context) {
    this.project(ctx);
    this.db
      .prepare("DELETE FROM projects WHERE owner=? AND id=?")
      .run(ctx.owner, ctx.projectId);
    rmSync(join(this.root, id.parse(ctx.owner), id.parse(ctx.projectId)), {
      recursive: true,
      force: true,
    });
  }
  version(ctx: Context, key?: string | null): Version {
    const versionId = key ?? this.project(ctx).head;
    if (!versionId) throw new Problem(409, "Save a version first");
    const row = this.db
      .prepare(
        "SELECT id,projectId,parentId,origin,label,createdAt,script,metadata,stats,glb,preview FROM versions WHERE owner=? AND projectId=? AND id=?",
      )
      .get(ctx.owner, ctx.projectId, versionId) as Stored | undefined;
    if (!row) missing();
    return {
      ...row,
      metadata: {
        kind: "model",
        detail: "standard",
        ...JSON.parse(row.metadata),
      },
      stats: JSON.parse(row.stats),
    };
  }
  private recent = new Map<string, Model>();
  private heavy = Promise.resolve();
  checkLevel(level: Detail) {
    if (levels.indexOf(level) > levels.indexOf(this.c.MAX_DETAIL))
      throw new Problem(
        422,
        "Maximum detail is " + quality[this.c.MAX_DETAIL].label,
      );
  }
  async worker<T>(
    key: string,
    level: Detail,
    fn: (s: Session) => Promise<T>,
    signal?: AbortSignal,
  ) {
    const execute = async (s: Session) => {
      const stop = () => s.close(Error("Generation cancelled"));
      signal?.addEventListener("abort", stop, { once: true });
      try {
        signal?.throwIfAborted();
        return await fn(s);
      } finally {
        signal?.removeEventListener("abort", stop);
      }
    };
    if (level === "standard" || level === "draft")
      return this.pool.use(key, execute);
    const job = this.heavy.then(async () => {
      signal?.throwIfAborted();
      if (process.memoryUsage.rss() > this.c.HEAVY_RSS_MIB * 1048576)
        throw new Problem(503, "Memory pressure. Try again or lower detail.");
      const s = await createSession({
        detail: level,
        timeoutMs: Math.max(
          this.c.EVAL_TIMEOUT_MS,
          quality[level].worker * 1000,
        ),
        maxOutputBytes: this.c.MAX_OUTPUT_BYTES,
      });
      try {
        return await execute(s);
      } finally {
        s.close();
      }
    });
    this.heavy = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }
  async evaluate(
    ctx: Context & { signal?: AbortSignal },
    draft: Draft,
    quad: boolean | "validate" | "close" = false,
    skipLint = false,
  ) {
    const detail = draft.detail ?? "standard";
    this.checkLevel(detail);
    ctx.signal?.throwIfAborted();
    const key = createHash("sha256")
      .update(
        JSON.stringify([
          ctx.owner,
          ctx.projectId,
          1,
          draft.script,
          detail,
          draft.kind,
          draft.units,
          draft.camera,
          quad,
        ]),
      )
      .digest("hex");
    const hit = this.recent.get(key);
    if (hit) return { ...hit };
    const result = await this.worker(
      ctx.owner + "/" + ctx.projectId,
      detail,
      (s) => evaluate(s, draft, quad, skipLint),
      ctx.signal,
    );
    if (
      result.glb.length + (result.lod?.length ?? 0) < 16000000 &&
      result.preview.length < 3000000 &&
      result.script.length < 100000
    ) {
      if (this.recent.size >= 4)
        this.recent.delete(this.recent.keys().next().value!);
      this.recent.set(key, { ...result });
    }
    return result;
  }
  assertHead(ctx: Context, parent: string | null) {
    if (this.project(ctx).head !== parent)
      throw new Problem(
        409,
        "The project has changed. Reload the latest version.",
      );
  }
  save(
    ctx: Context,
    parent: string | null,
    model: Model,
    origin: Version["origin"],
    label: string,
    prompt?: string,
  ) {
    this.assertHead(ctx, parent);
    const key = randomUUID(),
      url = "/api/projects/" + ctx.projectId + "/versions/" + key + "/";
    const { script, stats, metadata } = model;
    const version: Version = {
      id: key,
      projectId: ctx.projectId,
      parentId: parent,
      origin,
      label,
      createdAt: Date.now(),
      script,
      stats,
      metadata,
      glb: url + "glb",
      preview: url + "preview",
    };
    try {
      this.write(ctx, key, "glb", model.glb);
      if (model.lod) this.write(ctx, key, "lod", model.lod);
      this.write(ctx, key, "png", model.preview);
      this.db.transaction(() => {
        this.assertHead(ctx, parent);
        this.db
          .prepare("INSERT INTO versions VALUES(?,?,?,?,?,?,?,?,?,?,?,?)")
          .run(
            key,
            ctx.owner,
            ctx.projectId,
            parent,
            origin,
            label,
            version.createdAt,
            script,
            JSON.stringify(metadata),
            JSON.stringify(stats),
            version.glb,
            version.preview,
          );
        this.db
          .prepare("UPDATE projects SET head=? WHERE id=? AND owner=?")
          .run(key, ctx.projectId, ctx.owner);
        if (prompt)
          this.db
            .prepare("INSERT INTO candidates VALUES(?,?,?,?,?,?,?)")
            .run(
              randomUUID(),
              ctx.owner,
              ctx.projectId,
              key,
              prompt,
              script,
              JSON.stringify(stats),
            );
      })();
      return version;
    } catch (e) {
      for (const ext of ["glb", "png", "lod"])
        rmSync(this.file(ctx, key, ext), { force: true });
      throw e;
    }
  }
  duplicate(ctx: Context, name: string) {
    const current = this.project(ctx);
    const copy = this.create(ctx.owner, name);
    const target = { owner: ctx.owner, projectId: copy.id };
    try {
      if (current.head) {
        const v = this.version(ctx, current.head);
        this.save(
          target,
          null,
          {
            ...v,
            lod: v.metadata.lod
              ? readFileSync(this.file(ctx, v.id, "lod"))
              : undefined,
            glb: readFileSync(this.file(ctx, v.id, "glb")),
            preview: readFileSync(this.file(ctx, v.id, "png")),
            findings: [],
          },
          "manual",
          "Duplicated snapshot",
        );
      }
      return this.project(target);
    } catch (e) {
      this.remove(target);
      throw e;
    }
  }
  geometry(ctx: Context, version: Version) {
    return readFileSync(this.file(ctx, version.id, "glb"));
  }
  propose(ctx: Context, parent: Version, m: Model, label: string) {
    this.assertHead(ctx, parent.id);
    const id = randomUUID();
    const data = {
      id,
      parentId: parent.id,
      script: m.script,
      metadata: m.metadata,
      stats: m.stats,
      diff: scriptDiff(parent.script, m.script),
      checks: m.checks ?? [],
      preview:
        "/api/projects/" + ctx.projectId + "/proposals/" + id + "/preview",
    };
    this.write(ctx, id, "png", m.preview);
    try {
      this.db
        .prepare("INSERT INTO proposals VALUES(?,?,?,?,?,?)")
        .run(
          id,
          ctx.owner,
          ctx.projectId,
          parent.id,
          JSON.stringify({ ...data, label }),
          Date.now() + 3600000,
        );
    } catch (error) {
      rmSync(this.file(ctx, id, "png"), { force: true });
      throw error;
    }
    return data;
  }
  proposal(ctx: Context, key: string): Proposal & { label: string } {
    const row = this.db
      .prepare(
        "SELECT data FROM proposals WHERE owner=? AND projectId=? AND id=? AND expires>?",
      )
      .get(ctx.owner, ctx.projectId, key, Date.now()) as
      { data: string } | undefined;
    return row ? JSON.parse(row.data) : missing();
  }
  discard(ctx: Context, key: string) {
    this.db
      .prepare("DELETE FROM proposals WHERE owner=? AND projectId=? AND id=?")
      .run(ctx.owner, ctx.projectId, key);
    rmSync(this.file(ctx, key, "png"), { force: true });
  }
  cleanup() {
    const now = Date.now();
    for (const table of ["jobs", "proposals"]) {
      const rows = this.db
        .prepare(
          "SELECT id,owner,projectId," +
            (table === "jobs" ? "format" : "'png' format") +
            " FROM " +
            table +
            " WHERE expires<=?",
        )
        .all(now) as (Context & { id: string; format: string })[];
      for (const row of rows)
        rmSync(this.file(row, row.id, slug.parse(row.format)), { force: true });
    }
    for (const table of ["proposals", "jobs"])
      this.db.prepare("DELETE FROM " + table + " WHERE expires<=?").run(now);
    this.db.prepare("DELETE FROM mcp_links WHERE expires<=?").run(now);
    this.db
      .prepare("DELETE FROM mcp_audit WHERE stamp<?")
      .run(now - 90 * 86400000);
    this.db
      .prepare(
        "DELETE FROM mcp_runs WHERE createdAt<? OR (operation='export' AND NOT EXISTS (SELECT 1 FROM jobs WHERE jobs.id=mcp_runs.id))",
      )
      .run(now - 7 * 86400000);
    this.db.prepare("DELETE FROM limits WHERE stamp<?").run(now - 3600000);
  }
  sweep() {
    for (const owner of readdirSync(this.root)) {
      if (!id.safeParse(owner).success) continue;
      const dir = join(this.root, owner);
      for (const projectId of readdirSync(dir)) {
        if (!id.safeParse(projectId).success) continue;
        const dirPath = join(dir, projectId);
        if (!existsSync(dirPath)) continue;
        const known = new Set(
          ["versions", "proposals", "jobs"].flatMap((table) =>
            (
              this.db
                .prepare(
                  "SELECT id FROM " + table + " WHERE owner=? AND projectId=?",
                )
                .all(owner, projectId) as { id: string }[]
            ).map((r) => r.id),
          ),
        );
        for (const file of readdirSync(dirPath))
          if (
            /^[0-9a-f-]{36}\.[a-z0-9]+$/.test(file) &&
            !known.has(file.split(".")[0])
          )
            rmSync(join(dirPath, file), { force: true });
      }
    }
  }
}
