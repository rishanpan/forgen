import { registerMcp, connectorCors } from "./mcp";
import { catalogStore } from "./portable";
import { Streams } from "./streams";
import Fastify, { type FastifyRequest } from "fastify";

import helmet from "@fastify/helmet";
import cors from "@fastify/cors";
import { z } from "zod";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createReadStream, mkdirSync } from "node:fs";
import { auth, type Lookup } from "./auth";
import { type Config, Problem, missing } from "./config";
import { openDb } from "./db";
import { Meter, Slots, rate } from "./limits";
import { Models } from "./models";
import { Studio } from "./workflow";
import { Exports } from "./exports";
import {
  SessionPool,
  getSpec,
  getTopic,
  scriptDiff,
  locatePart,
} from "../../../packages/engine/src/index";
import { Library } from "../../../packages/library/src/index";
import {
  id,
  slug,
  category,
  projectInput,
  manual,
  generate,
  edit,
  exportInput,
  type ProjectCard,
} from "../../../packages/shared/src/index";

const project = z.strictObject({ id }),
  pair = project.extend({ key: id });
const empty = z.strictObject({});
const pagination = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});
const ctx = (req: FastifyRequest) => ({
  owner: req.owner,
  projectId: project.parse(req.params).id,
});
function keyed(req: FastifyRequest) {
  const { id, key } = pair.parse(req.params);
  return { owner: req.owner, projectId: id, key };
}
// Bound the dimensions declared by supported image containers before forwarding.
function validDimensions(b: Buffer, type: string) {
  const safe = (width: number, height: number) =>
    width > 0 &&
    height > 0 &&
    width <= 8192 &&
    height <= 8192 &&
    width * height <= 16777216;
  if (type === "png")
    return (
      b.length >= 45 &&
      b.readUInt32BE(8) === 13 &&
      b.toString("latin1", 12, 16) === "IHDR" &&
      safe(b.readUInt32BE(16), b.readUInt32BE(20)) &&
      b.toString("latin1", b.length - 8, b.length - 4) === "IEND"
    );
  if (type === "webp") {
    if (b.length < 30 || b.readUInt32LE(4) + 8 !== b.length) return false;
    const tag = b.toString("latin1", 12, 16);
    if (tag === "VP8X")
      return safe(b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1);
    if (tag === "VP8L" && b[20] === 47) {
      const packed = b.readUInt32LE(21);
      return safe((packed & 16383) + 1, ((packed >>> 14) & 16383) + 1);
    }
    return (
      tag === "VP8 " &&
      b.readUIntBE(23, 3) === 0x9d012a &&
      safe(b.readUInt16LE(26) & 16383, b.readUInt16LE(28) & 16383)
    );
  }
  if (b.readUInt16BE(b.length - 2) !== 0xffd9) return false;
  for (let i = 2; i + 4 <= b.length;) {
    if (b[i++] !== 255) return false;
    while (b[i] === 255) i++;
    if (i + 3 > b.length) return false;
    const marker = b[i++],
      len = b.readUInt16BE(i);
    if (len < 2 || i + len > b.length || marker === 0xda) return false;
    if (marker >= 192 && marker <= 207 && ![196, 200, 204].includes(marker))
      return len >= 8 && safe(b.readUInt16BE(i + 5), b.readUInt16BE(i + 3));
    i += len;
  }
  return false;
}
function checkImage(uri?: string) {
  if (!uri) return;
  const [header, content] = uri.split(","),
    bytes = Buffer.from(content, "base64");
  const type = header.split(/[\/;]/)[1];
  const signature =
    type === "png"
      ? bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a"
      : type === "jpeg"
        ? bytes.subarray(0, 3).toString("hex") === "ffd8ff"
        : bytes.toString("latin1", 0, 4) === "RIFF" &&
          bytes.toString("latin1", 8, 12) === "WEBP";
  if (
    !signature ||
    bytes.length > 2097152 ||
    bytes.length < 24 ||
    bytes.toString("base64") !== content ||
    !validDimensions(bytes, type)
  )
    throw new Problem(400, "Invalid reference image or larger than 2 MiB");
}
export async function createServer(
  c: Config,
  assets = fileURLToPath(new URL("./library/", import.meta.url)),
  accountLookup?: Lookup,
) {
  mkdirSync(c.DATA_DIR, { mode: 0o700, recursive: true });
  const app = Fastify({
    logger: c.NODE_ENV !== "test",
    logController: new Fastify.LogController({ disableRequestLogging: true }),
    bodyLimit: 12 * 1024 * 1024,
    trustProxy: "loopback",
    requestTimeout: 30000,
    connectionTimeout: 0,
  });
  const db = openDb(c.DATABASE_PATH);
  const pool = new SessionPool(c.SESSION_POOL, 90000, {
    timeoutMs: Math.max(c.EVAL_TIMEOUT_MS, 180000),
    maxOutputBytes: c.MAX_OUTPUT_BYTES,
  });
  const catalog = catalogStore(db),
    library = new Library(catalog, assets),
    models = new Models(db, pool, c),
    meter = new Meter(db, c),
    slots = new Slots(c.USER_CONCURRENCY, Math.min(4, c.SESSION_POOL));
  const streams = new Streams();
  const examples = new Map(
    [...library.entries.values()].map((e) => [e.script, e.id]),
  );
  const jobs = new Exports(models, c, slots),
    studio = new Studio(
      models,
      library,
      meter,
      c,
      await pool.use("spec", getSpec),
      await pool.use("spec", async (s) =>
        Object.fromEntries(
          await Promise.all(
            [
              "scene",
              "patterns",
              "deform",
              "curves",
              "stdlib",
              "limits",
              "uv",
              "remesh",
            ].map(async (topic) => [topic, await getTopic(s, topic)]),
          ),
        ),
      ),
    );
  models.cleanup();
  models.sweep();
  const timer = setInterval(() => {
    try {
      models.cleanup();
    } catch {
      app.log.error("Asset cleanup failed");
    }
  }, 600000);
  timer.unref();
  app.addHook("onClose", async () => {
    clearInterval(timer);
    await mcp.drain();
    await jobs.drain();
    pool.close();
    await studio.close();
    if (catalog !== db) catalog.close();
    db.close();
  });
  app.setErrorHandler((e, req, res) => {
    const status =
      e instanceof Problem
        ? e.status
        : e instanceof z.ZodError
          ? 400
          : typeof e === "object" &&
              e &&
              "statusCode" in e &&
              Number(e.statusCode) < 500
            ? Number(e.statusCode)
            : e instanceof Error && e.message.includes("busy")
              ? 429
              : e instanceof Error && e.message.includes("timed out")
                ? 504
                : e instanceof Error && e.message.includes("byte limit")
                  ? 413
                  : 500;
    if (status >= 500)
      req.log.error({ status, route: req.routeOptions.url }, "Request failed");
    const message =
      e instanceof Problem
        ? e.message
        : e instanceof z.ZodError
          ? "Invalid input: " +
            e.issues.map((x) => x.path.join(".") || "request").join(", ")
          : status === 504
            ? "Geometry operation timed out"
            : status === 413
              ? "Input or output exceeds size limits"
              : status === 429
                ? "Geometry busy. Try again."
                : status < 500
                  ? "Invalid request"
                  : "Request failed";
    res.code(status).send({ error: message });
  });
  app.setNotFoundHandler((_req, res) =>
    res.code(404).send({ error: "Resource not found" }),
  );
  app.addHook("onResponse", async (req, res) =>
    req.log.info(
      {
        method: req.method,
        route: req.routeOptions.url,
        status: res.statusCode,
        ms: Math.round(res.elapsedTime),
      },
      "Request completed",
    ),
  );

  await app.register(helmet, {
    crossOriginResourcePolicy: { policy: "cross-origin" },
  });
  connectorCors(app, c);
  await app.register(cors, {
    delegator: (req, done) => {
      const path = req.url.split("?")[0];
      const remote =
        path === c.MCP_PATH ||
        path.startsWith("/.well-known/") ||
        path.startsWith("/files/");
      done(
        null,
        remote
          ? {
              origin: [c.WEB_ORIGIN, ...c.MCP_ORIGINS],
              methods: ["GET", "POST", "OPTIONS", "DELETE"],
              allowedHeaders: [
                "authorization",
                "content-type",
                "accept",
                "mcp-protocol-version",
                "mcp-session-id",
                "last-event-id",
                "mcp-method",
                "mcp-name",
                "mcp-header",
              ],
              exposedHeaders: [
                "WWW-Authenticate",
                "MCP-Session-Id",
                "MCP-Protocol-Version",
              ],
            }
          : {
              origin: c.WEB_ORIGIN,
              methods: ["GET", "POST", "DELETE", "PATCH", "OPTIONS"],
              allowedHeaders: ["content-type", "authorization"],
            },
      );
    },
  });
  const owner = auth(app, db, c, accountLookup);
  const mcp = registerMcp(
    app,
    { db, c, models, slots, jobs, studio, meter, allow },
    owner,
  );
  app.addHook("preValidation", async (req) => {
    const path = req.routeOptions.url;
    if (
      ![
        "/api/projects",
        "/api/projects/:id/versions",
        "/api/projects/:id/compare",
        "/api/library",
        "/api/projects/:id/runs/:key",
      ].includes(path ?? "") ||
      req.method !== "GET"
    )
      empty.parse(req.query);
    if (req.method === "DELETE" && req.body !== undefined)
      empty.parse(req.body);
  });
  app.get("/healthz", async () => ({ ok: true }));
  app.get("/readyz", async () => {
    db.prepare("SELECT 1").get();
    try {
      await pool.use("spec", getSpec);
    } catch {
      throw new Problem(503, "Engine unavailable");
    }
    return { ok: true };
  });
  app.get("/api/usage", async (req) => meter.usage(req.owner));
  app.get("/api/library", async (req) => {
    const {
      q,
      category: filter,
      limit,
      offset,
    } = pagination
      .extend({
        q: z.string().max(200).default(""),
        category: category.optional(),
      })
      .parse(req.query);
    const list = q
      ? library.retrieve(q, filter, 100)
      : [...library.entries.values()].filter(
          (e) => !filter || e.category === filter,
        );
    return list.slice(offset, offset + limit).map((e) => ({
      id: e.id,
      title: e.title,
      category: e.category,
      detail: e.detail,
      tags: e.tags,
      prompt: e.prompt,
      stats: e.stats,
      units: e.units,
      preview: "/api/library/" + e.id + "/preview",
    }));
  });
  const lookup = (req: FastifyRequest) =>
    library.entries.get(z.strictObject({ slug }).parse(req.params).slug) ??
    missing();
  app.get("/api/library/:slug", async (req) => {
    const item = lookup(req);
    return { ...item, preview: "/api/library/" + item.id + "/preview" };
  });
  app.get("/api/library/:slug/preview", async (req, res) =>
    res
      .type("image/png")
      .header("Cache-Control", "public, max-age=3600")
      .send(createReadStream(join(assets, lookup(req).preview))),
  );
  const root = "/api/projects",
    p = root + "/:id",
    v = p + "/versions",
    proposal = p + "/proposals/:key",
    job = p + "/exports/:key";
  app.post(root, async (req, res) =>
    res
      .code(201)
      .send(models.create(req.owner, projectInput.parse(req.body).name)),
  );
  app.get(root, async (req) => {
    const { limit, offset } = pagination.parse(req.query);
    const rows = db
      .prepare(
        "SELECT p.id,p.name,p.head,p.createdAt,coalesce(v.createdAt,p.createdAt) updatedAt,v.preview,v.stats,v.script FROM projects p LEFT JOIN versions v ON p.head=v.id AND p.owner=v.owner AND p.id=v.projectId WHERE p.owner=? ORDER BY p.createdAt DESC,p.rowid DESC LIMIT ? OFFSET ?",
      )
      .all(req.owner, limit, offset) as (Omit<
      ProjectCard,
      "reference" | "stats"
    > & { script: string | null; stats: string | null })[];
    return rows.map(({ script, stats, ...project }) => ({
      ...project,
      stats: stats ? JSON.parse(stats) : null,
      reference: script ? (examples.get(script) ?? null) : null,
    }));
  });
  app.get(p, async (req) => models.project(ctx(req)));
  app.patch(p, async (req) => {
    const context = ctx(req);
    db.prepare("UPDATE projects SET name=? WHERE owner=? AND id=?").run(
      projectInput.parse(req.body).name,
      context.owner,
      context.projectId,
    );
    return models.project(context);
  });
  app.post(p + "/duplicate", async (req, res) => {
    const context = ctx(req),
      name =
        projectInput.partial().parse(req.body ?? {}).name ??
        models.project(context).name.slice(0, 115) + " copy";
    return res.code(201).send(models.duplicate(context, name));
  });
  app.delete(p, async (req, res) => {
    const context = ctx(req);
    models.remove(context);
    streams.cancel(context);
    return res.code(204).send();
  });
  app.post(v, async (req, res) =>
    slots.use(req.owner, async () => {
      const context = ctx(req),
        body = manual.parse(req.body),
        head = models.project(context).head;
      if (body.parentId !== undefined)
        models.assertHead(context, body.parentId);
      const previous = head
        ? models.version(context, head).metadata
        : undefined;
      const m = await models.evaluate(context, {
        script: body.script,
        detail: body.detail ?? previous?.detail,
        kind: body.kind ?? previous?.kind,
        units: body.units ?? previous?.units,
        camera: body.camera ?? previous?.camera,
      });
      return res
        .code(201)
        .send(
          models.save(context, head, m, "manual", body.label ?? "Manual edit"),
        );
    }),
  );
  app.get(v, async (req) => {
    const context = ctx(req),
      { limit, offset } = pagination.parse(req.query);
    models.project(context);
    return db
      .prepare(
        "SELECT id,projectId,parentId,origin,label,createdAt,preview,glb FROM versions WHERE owner=? AND projectId=? ORDER BY createdAt DESC,rowid DESC LIMIT ? OFFSET ?",
      )
      .all(req.owner, context.projectId, limit, offset);
  });
  app.get(v + "/:key", async (req) => {
    const context = keyed(req);
    return models.version(context, context.key);
  });
  for (const [kind, ext, mime] of [
    ["preview", "png", "image/png"],
    ["lod", "lod", "model/gltf-binary"],
    ["glb", "glb", "model/gltf-binary"],
  ]) {
    app.get(v + "/:key/" + kind, async (req, res) => {
      const context = keyed(req);
      const saved = models.version(context, context.key);
      if (ext === "lod" && !saved.metadata.lod) missing();
      return res
        .type(mime)
        .send(createReadStream(models.file(context, context.key, ext)));
    });
  }
  app.post(v + "/:key/restore", async (req, res) =>
    slots.use(req.owner, async () => {
      const context = keyed(req),
        old = models.version(context, context.key),
        head = models.project(context).head;
      const body = z
        .strictObject({ parentId: id.optional() })
        .parse(req.body ?? {});
      if (body.parentId) models.assertHead(context, body.parentId);
      const m = await models.evaluate(context, {
        script: old.script,
        ...old.metadata,
      });
      return res
        .code(201)
        .send(
          models.save(
            context,
            head,
            m,
            "restore",
            ("Restore " + old.label).slice(0, 120),
          ),
        );
    }),
  );
  app.get(p + "/compare", async (req) => {
    const context = ctx(req),
      { from, to } = z.strictObject({ from: id, to: id }).parse(req.query);
    return {
      diff: scriptDiff(
        models.version(context, from).script,
        models.version(context, to).script,
      ),
    };
  });
  function allow(owner: string) {
    meter.check(owner);
    rate(db, "generate:" + owner, c.GENERATIONS_PER_HOUR, 3600000);
  }
  app.delete(p + "/runs/:key", async (req, res) => {
    const context = keyed(req);
    streams.stop(context, context.key);
    return res.code(204).send();
  });
  app.get(p + "/runs/:key", async (req, res) => {
    const context = keyed(req);
    models.project(context);
    const { after } = z
      .strictObject({ after: z.coerce.number().int().min(0).default(0) })
      .parse(req.query);
    streams.resume(context, context.key, res, after);
  });
  app.post(p + "/generate", async (req, res) =>
    slots.use(req.owner, async () => {
      const context = ctx(req),
        body = generate.parse(req.body),
        parent = models.project(context).head;
      if (body.parentId !== undefined)
        models.assertHead(context, body.parentId);
      checkImage(body.image);
      if (body.image && body.images?.length)
        throw new Problem(400, "Choose one reference field");
      body.images?.forEach(checkImage);
      if (body.detail === "extreme" && body.kind !== "landscape")
        throw new Problem(422, "Extreme is available for landscapes only.");
      models.checkLevel(body.detail);
      allow(req.owner);
      const s = streams.start(context, res, body.runId);
      try {
        const m = await studio.run({
          ...context,
          ...body,
          signal: s.signal,
          progress: (step, iteration, estimate) =>
            s.emit({ step, iteration, ...estimate }),
        });
        s.signal.throwIfAborted();
        const version = models.save(
          context,
          parent,
          m,
          "generate",
          body.label ?? "Generated model",
          body.prompt,
        );
        s.emit({ step: "done", version });
      } catch (e) {
        s.emit({
          step: "failed",
          error: e instanceof Problem ? e.message : "Generation failed",
        });
      } finally {
        s.finish();
      }
    }),
  );
  app.post(p + "/edit", async (req, res) =>
    slots.use(req.owner, async () => {
      const context = ctx(req),
        body = edit.parse(req.body),
        previous = models.version(context);
      if (body.parentId !== undefined)
        models.assertHead(context, body.parentId);
      body.images?.forEach(checkImage);
      if (body.part)
        try {
          locatePart(previous.script, body.part);
        } catch {
          throw new Problem(422, "Selected part not found");
        }
      allow(req.owner);
      if (body.detail === "extreme" && previous.metadata.kind !== "landscape")
        throw new Problem(422, "Extreme is available for landscapes only.");
      models.checkLevel(body.detail ?? previous.metadata.detail ?? "standard");
      const stream = body.runId
        ? streams.start(context, res, body.runId)
        : null;
      try {
        const controller = new AbortController();
        res.raw.once("close", () => controller.abort());
        const model = await studio.run({
          ...context,
          previous,
          detail: body.detail ?? previous.metadata.detail ?? "standard",
          kind: previous.metadata.kind ?? "model",
          budget: body.budget,
          camera: body.camera,
          prompt: body.instruction,
          images: body.images,
          part: body.part,
          inspector: body.parameters,
          signal: stream?.signal ?? controller.signal,
          progress: (step, iteration, estimate) =>
            stream?.emit({ step, iteration, ...estimate }),
        });
        (stream?.signal ?? controller.signal).throwIfAborted();
        if (
          model.script === previous.script &&
          model.metadata.detail === previous.metadata.detail
        )
          throw new Problem(422, "Edit did not change the script");
        const proposed = models.propose(
          context,
          previous,
          model,
          body.label ?? "Proposed edit",
        );
        if (!stream) return proposed;
        stream.emit({ step: "done", proposal: proposed });
      } catch (e) {
        if (!stream) throw e;
        stream.emit({
          step: "failed",
          error: e instanceof Problem ? e.message : "Edit failed",
        });
      } finally {
        stream?.finish();
      }
    }),
  );
  app.get(proposal + "/preview", async (req, res) => {
    const context = keyed(req);
    models.proposal(context, context.key);
    return res
      .type("image/png")
      .send(createReadStream(models.file(context, context.key, "png")));
  });
  app.post(proposal + "/accept", async (req, res) =>
    slots.use(req.owner, async () => {
      empty.parse(req.body ?? {});
      const context = keyed(req),
        data = models.proposal(context, context.key);
      models.assertHead(context, data.parentId);
      const model = await models.evaluate(context, {
        script: data.script,
        ...data.metadata,
      });
      models.proposal(context, context.key);
      const version = models.save(
        context,
        data.parentId,
        model,
        "ai-edit",
        data.label,
      );
      models.discard(context, context.key);
      return res.code(201).send(version);
    }),
  );
  app.post(proposal + "/reject", async (req, res) => {
    empty.parse(req.body ?? {});
    const context = keyed(req);
    models.proposal(context, context.key);
    models.discard(context, context.key);
    return res.code(204).send();
  });
  app.post(p + "/export", async (req, res) => {
    const context = ctx(req);
    models.project(context);
    return res
      .code(202)
      .send(jobs.submit(context, exportInput.parse(req.body)));
  });
  app.get(job, async (req) => {
    const context = keyed(req);
    return jobs.get(context, context.key).job;
  });
  app.get(job + "/download", async (req, res) => {
    const context = keyed(req),
      { job, format } = jobs.get(context, context.key);
    if (job.status !== "done") throw new Problem(409, "Export is not ready");
    return res
      .header(
        "Content-Disposition",
        'attachment; filename="model.' + format + '"',
      )
      .type("application/octet-stream")
      .send(createReadStream(models.file(context, context.key, format)));
  });
  return app;
}
