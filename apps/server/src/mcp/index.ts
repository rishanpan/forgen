import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  createMcpHandler,
  McpServer,
  type CallToolResult,
  type ServerContext,
} from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { readFile, stat } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import {
  id,
  detail,
  kind,
  prompt,
  partName,
  view,
  exportInput,
  gameOptions,
} from "../../../../packages/shared/src";
import { Problem, type Config } from "../config";
import {
  accountRoutes,
  discovery,
  verifier,
  type Resolve,
  type Principal,
  audit,
  charge,
} from "./access";
import { signedLinks } from "./links";
import { tasks, type Services } from "./tasks";

const viewer = "ui://forgen/model-v1.html",
  mimeType = "text/html;profile=mcp-app";
const requestKey = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,80}$/)
  .optional()
  .describe("Reuse this unique key to retry the same request for seven days.");
const project = {
  projectId: id.describe(
    "Forgen project UUID belonging to the signed-in account.",
  ),
};
const schemas = {
  generate_model: z.strictObject({
    prompt,
    kind: kind.default("model"),
    detail: detail.default("standard"),
    seed: z.int().min(0).max(2147483647).optional(),
    requestKey,
  }),
  get_job: z.strictObject({
    cancel: z
      .boolean()
      .optional()
      .describe("Cancel an active generation or edit with write access."),
    jobId: id,
    waitSeconds: z
      .int()
      .min(0)
      .max(15)
      .default(0)
      .describe("Optionally long poll and report changing stages."),
  }),
  list_projects: z.strictObject({
    limit: z.int().min(1).max(50).default(20),
    offset: z.int().min(0).default(0),
  }),
  get_project: z.strictObject(project),
  edit_model: z.strictObject({ ...project, instruction: prompt, requestKey }),
  set_parameters: z.strictObject({
    ...project,
    parameters: z
      .record(partName, z.number().finite())
      .refine((v) => Object.keys(v).length > 0 && Object.keys(v).length <= 100)
      .describe(
        "Numeric values keyed by exact inspector parameter name, in its displayed units.",
      ),
  }),
  export_model: z.strictObject({
    ...project,
    format: z.enum([
      "glb",
      "stl",
      "step",
      "3mf",
      "obj",
      "game-package",
      "terrain-package",
    ]),
    preset: z
      .enum(["print", "game"])
      .optional()
      .describe(
        "Use game for an optimized GLB or tiled terrain ZIP. Other formats use print.",
      ),
    options: gameOptions
      .optional()
      .describe(
        "Game settings. Budget 0 preserves detail. Resolution applies to terrain only.",
      ),
  }),
  render_preview: z.strictObject({ ...project, view: view.default("iso") }),
  get_usage: z.strictObject({}),
};
type Name = keyof typeof schemas;
const descriptions: Record<Name, string> = {
  generate_model:
    "Create a new saved Forgen project using the account’s AI budget. Extreme requires landscape. Returns immediately with projectId and jobId. Poll get_job.",
  get_job:
    "Check a generation, edit or export. Poll while queued or running. A completed export has a signed URL valid for 15 minutes.",
  list_projects:
    "List your projects newest first, with saved parameters, triangle counts and short-lived preview links.",
  get_project:
    "Inspect the latest saved version, named numeric parameters, dimensions, triangle count and preview. Open the studio link for interactive editing.",
  edit_model:
    "Use AI budget to edit an existing project and save a new version. The previous version remains in history. Poll get_job for completion.",
  set_parameters:
    "Set one or more exposed numeric parameters together without an AI call. Validates the model before saving a version.",
  export_model:
    "Export a saved scene. Game packages are optimized GLBs and terrain packages are ZIPs. Use the private URL within 15 minutes, or poll get_job for a slow export.",
  render_preview:
    "Render a PNG of the saved scene from the specified camera view. Quad shows four angles.",
  get_usage:
    "Check daily and monthly spend and remaining budget in USD, shared with the web account.",
};
const scope = (name: Name) =>
  name === "export_model"
    ? "export"
    : ["generate_model", "edit_model", "set_parameters"].includes(name)
      ? "write"
      : "read";
function result(data: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data) }],
    structuredContent: data,
  };
}
const image = (b: Buffer) => ({
  type: "image" as const,
  mimeType: "image/png",
  data: b.toString("base64"),
});
export function connectorCors(app: FastifyInstance, c: Config) {
  const origins = new Set([...c.MCP_ORIGINS, c.WEB_ORIGIN]);
  app.addHook("onRequest", async (req) => {
    const path =
      req.method === "OPTIONS"
        ? req.url.split("?")[0]
        : (req.routeOptions.url ?? "");
    if (
      path !== c.MCP_PATH &&
      !path.startsWith("/.well-known/") &&
      !path.startsWith("/files/")
    )
      return;
    if (req.headers.origin && !origins.has(req.headers.origin))
      throw new Problem(403, "Origin denied");
    if (
      c.PUBLIC_API_URL &&
      req.headers.host?.toLowerCase() !== new URL(c.PUBLIC_API_URL).host
    )
      throw new Problem(403, "Host denied");
  });
}

export function registerMcp(
  app: FastifyInstance,
  s: Services,
  resolve: Resolve,
) {
  const { db, c, models } = s;
  const url = c.PUBLIC_API_URL ? c.PUBLIC_API_URL + c.MCP_PATH : undefined;
  accountRoutes(app, db, url);
  if (!url) return { drain: async () => {} };
  const challenge = discovery(app, c, url);
  const verify = verifier(db, c, url, resolve);
  const link = signedLinks(app, models, c);
  const service = tasks(s, link);
  const widget = c.MCP_WIDGET === "on";
  let html: Promise<string> | undefined;
  function build(p: Principal) {
    const { owner } = p;
    const server = new McpServer({
      name: "forgen",
      title: "Forgen",
      version: "0.2.0",
    });
    if (widget)
      server.registerResource(
        "Forgen viewer",
        viewer,
        { mimeType, description: "Orbit a model and open it in Forgen." },
        async () => {
          const text = await (html ??= readFile(
            new URL("./viewer.html", import.meta.url),
            "utf8",
          ));
          return {
            contents: [
              {
                uri: viewer,
                mimeType,
                text,
                _meta: {
                  ui: {
                    prefersBorder: true,
                    csp: { connectDomains: [], resourceDomains: [] },
                  },
                },
              },
            ],
          };
        },
      );
    async function projectResult(projectId: string, versionId?: string) {
      const ctx = { owner, projectId },
        v = models.version(ctx, versionId);
      const response = result(service.info(ctx, v));
      response.content.push(
        image(await readFile(models.file(ctx, v.id, "png"))),
      );
      if (widget && p.scopes.includes("export")) {
        const path = models.file(ctx, v.id, v.metadata.lod ? "lod" : "glb");
        if ((await stat(path)).size <= 6 * 1024 * 1024)
          response._meta = { model: (await readFile(path)).toString("base64") };
      }
      return response;
    }
    function register<K extends Name>(
      name: K,
      run: (
        input: z.output<(typeof schemas)[K]>,
        notify: (text: string, percent?: number) => Promise<void>,
        signal: AbortSignal,
      ) => Promise<CallToolResult> | CallToolResult,
    ) {
      const permission = scope(name);
      const ui = widget && ["get_project", "generate_model"].includes(name);
      server.registerTool(
        name,
        {
          description: descriptions[name],
          inputSchema: schemas[name] as z.ZodObject,
          annotations: {
            readOnlyHint: permission !== "write" && name !== "get_job",
            destructiveHint: false,
            idempotentHint: permission === "read" || name === "set_parameters",
            openWorldHint: name === "generate_model" || name === "edit_model",
          },
          _meta: {
            securitySchemes: [{ type: "oauth2", scopes: ["profile"] }],
            ...(ui
              ? { ui: { resourceUri: viewer }, "openai/outputTemplate": viewer }
              : {}),
          },
        },
        async (args: unknown, ctx: ServerContext) => {
          try {
            if (!p.scopes.includes(permission))
              throw new Problem(
                403,
                "Token requires " + permission + " permission.",
              );
            const token = ctx.mcpReq._meta?.progressToken;
            let progress = 0;
            const notify = async (message: string, percent?: number) => {
              if (token !== undefined)
                await ctx.mcpReq.notify({
                  method: "notifications/progress",
                  params: {
                    progressToken: token,
                    progress: percent ?? ++progress,
                    total: percent === undefined ? undefined : 100,
                    message,
                  },
                });
            };
            const response = await run(
              args as z.output<(typeof schemas)[K]>,
              notify,
              ctx.mcpReq.signal,
            );
            audit(db, p, name, "ok");
            return response;
          } catch (e) {
            audit(
              db,
              p,
              name,
              e instanceof Problem ? String(e.status) : "error",
            );
            return {
              isError: true,
              content: [
                {
                  type: "text" as const,
                  text:
                    e instanceof Problem
                      ? e.message
                      : "Operation failed. Check the model and try again.",
                },
              ],
            };
          }
        },
      );
    }
    register("get_usage", () =>
      result({ ...s.meter.usage(owner), currency: "USD" }),
    );
    register("list_projects", ({ limit, offset }) => {
      const rows = db
        .prepare(
          `
        SELECT p.id AS projectId,p.name,p.head AS versionId,p.createdAt,
               v.createdAt AS updatedAt,json_extract(v.stats,'$.tris') AS triangles,
               json_extract(v.metadata,'$.kind') AS kind,json_extract(v.metadata,'$.detail') AS detail,
               json_extract(v.metadata,'$.units') AS units,json_extract(v.metadata,'$.parameters') AS parameters
        FROM projects p LEFT JOIN versions v
          ON v.id=p.head AND v.projectId=p.id AND v.owner=p.owner
        WHERE p.owner=? ORDER BY p.createdAt DESC,p.rowid DESC LIMIT ? OFFSET ?`,
        )
        .all(owner, limit, offset) as {
        projectId: string;
        versionId: string | null;
        parameters: string | null;
      }[];
      // Sign links in a single transaction and never fetch scripts or mesh bytes here.
      const projects = db.transaction(() =>
        rows.map((row) => {
          const preview = row.versionId
            ? link({ owner, projectId: row.projectId }, row.versionId, "png")
            : null;
          return {
            ...row,
            parameters: row.parameters ? JSON.parse(row.parameters) : [],
            url: c.WEB_ORIGIN + "/app/p/" + row.projectId,
            previewUrl: preview?.url ?? null,
            expiresAt: preview?.expiresAt ?? null,
          };
        }),
      )();
      return result({ projects });
    });
    register("get_project", ({ projectId }) => projectResult(projectId));
    register("generate_model", async (input, notify) => {
      const run = service.launch(p, input);
      await notify(run.stage, run.percent);
      return result(run);
    });
    register("edit_model", async (input, notify) => {
      const run = service.launch(p, input);
      await notify(run.stage, run.percent);
      return result(run);
    });
    register(
      "get_job",
      async ({ jobId, waitSeconds, cancel }, notify, signal) => {
        if (cancel) service.cancel(p, jobId);
        const end = Date.now() + waitSeconds * 1000;
        let last = "";
        for (;;) {
          const data = service.poll(p, jobId);
          if (data.stage + data.percent !== last) {
            last = data.stage + data.percent;
            await notify(
              data.stage + " · " + data.etaSeconds + "s remaining",
              data.percent,
            );
          }
          if (
            data.status === "done" ||
            data.status === "failed" ||
            Date.now() >= end
          ) {
            const out = result(data);
            if (
              data.status === "done" &&
              "versionId" in data &&
              typeof data.versionId === "string"
            )
              out.content.push(
                image(
                  await readFile(
                    models.file(
                      { owner, projectId: data.projectId },
                      data.versionId,
                      "png",
                    ),
                  ),
                ),
              );
            return out;
          }
          await wait(350, undefined, { signal });
        }
      },
    );
    register("set_parameters", async ({ projectId, parameters }, notify) => {
      await notify("Checking geometry");
      return result(await service.change({ owner, projectId }, parameters));
    });
    register("render_preview", async ({ projectId, view }, notify, signal) => {
      await notify("Rendering " + view);
      return {
        content: [
          image(
            await service.render(
              { owner, projectId },
              exportInput.parse({ format: "png", view, size: 768 }),
              signal,
            ),
          ),
        ],
      };
    });
    register(
      "export_model",
      async ({ projectId, format, preset, options }, notify, signal) => {
        const terrain = format === "terrain-package";
        const game = terrain || format === "game-package" || preset === "game";
        if (
          (game && preset === "print") ||
          (game && !terrain && format !== "glb" && format !== "game-package") ||
          (!game && options)
        )
          throw new Problem(422, "Choose a compatible format and preset.");
        const job = await service.output(
          p,
          projectId,
          exportInput.parse({
            format: terrain ? "zip" : game ? "glb" : format,
            game: game ? (options ?? {}) : undefined,
          }),
          notify,
          signal,
        );
        return result(job);
      },
    );
    return server;
  }
  const principals = new WeakMap<FastifyRequest, Principal>();
  app.route({
    url: c.MCP_PATH,
    method: ["GET", "POST", "DELETE"],
    bodyLimit: 128 * 1024,
    onRequest: async (req, res) => {
      res.header("Cache-Control", "no-store");
      try {
        const p = await verify(req);
        charge(db, c, p, "mcp.request");
        principals.set(req, p);
      } catch (e) {
        if (e instanceof Problem && e.status === 401)
          res.header(
            "WWW-Authenticate",
            challenge +
              (req.headers.authorization ? ', error="invalid_token"' : ""),
          );
        throw e;
      }
    },
    handler: async (req, res) => {
      const p = principals.get(req)!;
      const body = req.body as
        { method?: string; params?: { name?: unknown } } | undefined;
      if (body?.method === "tools/call") {
        const name = body.params?.name;
        audit(
          db,
          p,
          typeof name === "string" && Object.hasOwn(schemas, name)
            ? name
            : "unknown",
          "attempt",
        );
      }
      const handle = toNodeHandler(
        createMcpHandler(() => build(p), {
          legacy: "stateless",
          onerror: () => app.log.warn("MCP protocol error"),
        }),
      );
      for (const [key, value] of Object.entries(res.getHeaders()))
        if (value !== undefined) res.raw.setHeader(key, value);
      res.hijack();
      await handle(req.raw, res.raw, req.body);
    },
  });
  return service;
}
