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
  preview: Uint8Array;
  findings: string[];
  reviewImage?: Uint8Array;
};
export type Draft = Pick<Model, "script"> & {
  camera?: Metadata["camera"];
  units?: Metadata["units"];
};
export async function evaluate(
  s: Session,
  draft: Draft,
  quad = false,
): Promise<Model> {
  const script = scriptSchema.parse(draft.script);
  await tx(s, "reset");
  const o = await evalScript(s, script, draft.units ?? "m");
  if (!o.ok) throw new Problem(422, quad ? o.text : o.text.slice(0, 4096));
  let stats, parameters;
  try {
    stats = summarize(o);
    parameters = parseParameters(script);
  } catch (e) {
    throw new Problem(422, (e as Error).message);
  }
  const units = unit.parse(o.text.match(/\bunit=(\w+)/)?.[1] ?? "m");
  const metadata = { parameters, units, camera: draft.camera ?? null };
  const findings = (await lint(s)).findings
    .slice(0, 24)
    .map((f) => f.code + " " + f.part + ": " + f.message);
  const preview = await renderPng(s, {
    view: "iso",
    transparent: true,
    size: 1024,
  });
  return {
    script,
    metadata,
    stats,
    glb: await exportScene(s, "glb"),
    preview,
    findings,
    reviewImage: quad
      ? await renderPng(s, { view: "quad", transparent: false, size: 1024 })
      : undefined,
  };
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
    c: Config,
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
      metadata: JSON.parse(row.metadata),
      stats: JSON.parse(row.stats),
    };
  }
  async evaluate(ctx: Context, draft: Draft, quad = false) {
    return this.pool.use(ctx.owner + "/" + ctx.projectId, (s) =>
      evaluate(s, draft, quad),
    );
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
      for (const ext of ["glb", "png"])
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
    for (const table of ["sessions", "tokens", "proposals", "jobs"])
      this.db.prepare("DELETE FROM " + table + " WHERE expires<=?").run(now);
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
