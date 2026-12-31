import { afterEach, expect, it, vi } from "vitest";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, readFileSync, readdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { createServer } from "../apps/server/src/server";
import { config } from "../apps/server/src/config";
import { localIssuer, localUser } from "../scripts/local-issuer.mjs";
import type { Lookup } from "../apps/server/src/auth";
const issuer = localIssuer();
import type { FastifyInstance } from "fastify";
import Database from "better-sqlite3";
import type { Version } from "../packages/shared/src/index";
let app: FastifyInstance;
let dir: string;
const origin = "https://forgen-studio.netlify.app";
async function boot(
  overrides: Record<string, string> = {},
  lookup: Lookup = localUser,
  seed?: (db: Database.Database) => void,
) {
  dir = mkdtempSync(join(tmpdir(), "forgen-"));
  if (seed) {
    const db = new Database(join(dir, "forgen.db"));
    try {
      seed(db);
    } finally {
      db.close();
    }
  }
  app = await createServer(
    config({
      NODE_ENV: "test",
      DATA_DIR: dir,
      WEB_ORIGIN: origin,
      ...issuer.env,
      OPENROUTER_API_KEY: crypto.randomUUID(),
      ...overrides,
    }),
    resolve("dist/library"),
    lookup,
  );
  await app.ready();
}
afterEach(async () => {
  vi.restoreAllMocks();
  await app?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});
async function user(subject = "user_" + crypto.randomUUID()) {
  const headers = { origin, authorization: "Bearer " + issuer.token(subject) };
  const send = (
    method: "POST" | "PATCH" | "DELETE" | "GET",
    url: string,
    payload?: Record<string, unknown>,
  ) => app.inject({ method, url, payload, headers });
  return {
    send,

    get: (url: string) => send("GET", url),
    post: (url: string, payload: Record<string, unknown> = {}) =>
      send("POST", url, payload),
    headers,
  };
}
const root = "/api/projects";
const script = 'w = 40\nunits("mm")\nplate = box(w,30,4) | bevel(vertical,2,3)';
it("exercises health, public browsing, access controls, versions and real queued exports", async () => {
  await boot();
  for (const url of [
    "/healthz",
    "/readyz",
    "/api/library?category=mechanical",
    "/api/library/six-lug-flange",
    "/api/library/six-lug-flange/preview",
  ])
    expect((await app.inject(url)).statusCode, url).toBe(200);
  expect((await app.inject(root)).statusCode).toBe(401);
  const a = await user(),
    b = await user();
  const noToken = await app.inject({
    method: "POST",
    url: root,
    headers: { origin },
    payload: { name: "Demo" },
  });
  expect(noToken.statusCode).toBe(401);
  expect(
    (
      await app.inject({
        url: root,
        headers: { ...a.headers, origin: "https://other.example" },
      })
    ).statusCode,
  ).toBe(403);
  const id = (await a.post(root, { name: "Motor" })).json().id;
  const p = root + "/" + id,
    v = p + "/versions";
  expect((await b.get(root)).json()).toEqual([]);
  expect((await b.get(p)).statusCode).toBe(404);
  expect((await b.send("PATCH", p, { name: "Other" })).statusCode).toBe(404);
  expect((await a.send("PATCH", p, { name: "Motor mount" })).json().name).toBe(
    "Motor mount",
  );
  const saved = await a.post(v, { script });
  expect(saved.statusCode, saved.body).toBe(201);
  const first = saved.json<Version>();
  expect(first.metadata.units).toBe("mm");
  expect((await a.get(first.glb)).rawPayload.toString("ascii", 0, 4)).toBe(
    "glTF",
  );
  expect((await b.get(first.preview)).statusCode).toBe(404);
  expect((await b.post(v, { script })).statusCode).toBe(404);
  expect((await a.post(v, { script: "bad=boox()" })).statusCode).toBe(422);
  const second = (
    await a.post(v, { script: script.replace("40", "60"), parentId: first.id })
  ).json<Version>();
  expect(second.parentId).toBe(first.id);
  expect((await a.post(v, { script, parentId: first.id })).statusCode).toBe(
    409,
  );
  expect(
    (await a.get(p + "/compare?from=" + first.id + "&to=" + second.id)).json()
      .diff,
  ).toContain("+w = 60");
  const restored = (await a.post(v + "/" + first.id + "/restore")).json();
  expect(restored.origin).toBe("restore");
  expect(restored.parentId).toBe(second.id);
  expect((await a.get(v)).json()).toHaveLength(3);
  const copy = (await a.post(p + "/duplicate")).json();
  expect(copy.head).not.toBe(restored.id);
  expect(
    (await a.get(root + "/" + copy.id + "/versions/" + copy.head)).json()
      .script,
  ).toBe(script);
  const submission = await a.post(p + "/export", {
    part: "plate",
    format: "obj",
    units: "cm",
  });
  expect(submission.statusCode).toBe(202);
  const poll = p + "/exports/" + submission.json().id;
  expect((await b.get(poll)).statusCode).toBe(404);
  let job = submission.json();
  for (let i = 0; i < 120 && !job.download && job.status !== "failed"; i++) {
    await new Promise((r) => setTimeout(r, 30));
    job = (await a.get(poll)).json();
  }
  expect(job.status).toBe("done");
  expect((await b.get(job.download)).statusCode).toBe(404);
  const obj = await a.get(job.download);
  expect(obj.body).toContain("2.000000");
  expect(
    (await a.post(p + "/export", { format: "obj", part: "../file" }))
      .statusCode,
  ).toBe(400);
  expect((await b.send("DELETE", p)).statusCode).toBe(404);
  expect((await a.send("DELETE", p)).statusCode).toBe(204);
  expect((await a.get(first.glb)).statusCode).toBe(404);
});
it("refuses new calls before streaming on exhausted budgets and throttles API calls per local user", async () => {
  await boot({ DAILY_USD: "0", REQUESTS_PER_MINUTE: "2" });
  const a = await user();
  const p = root + "/" + (await a.post(root, { name: "Limits" })).json().id;
  const denied = await a.post(p + "/generate", {
    detail: "draft",
    prompt: "A wheel",
  });
  expect(denied.statusCode).toBe(429);
  expect(denied.body).toContain("budget");
  expect((await a.get(root)).statusCode).toBe(429);
  expect((await (await user()).get(root)).statusCode).toBe(200);
});
it("journals a repair in Mastra, critiques real PNGs, accounts usage and gates proposals", async () => {
  await boot();
  const a = await user(),
    p = root + "/" + (await a.post(root, { name: "Bearing" })).json().id;
  const approve = { approved: true, missing: [], edits: [] };
  const edit = { parameters: { w: 50 }, checks: [], edits: [] };
  const fixtures = [
    { script: script.replace("box", "boox") },
    { edits: [{ line: 3, remove: 1, text: script.split("\n")[2] }] },
    approve,
    edit,
    approve,
    edit,
    approve,
  ];
  const requests: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
    if (String(url) !== "https://openrouter.ai/api/v1/chat/completions")
      throw Error("Unexpected HTTP request");
    requests.push(String(options?.body));
    return Response.json({
      id: "gen-" + requests.length,
      object: "chat.completion",
      created: 1798545600,
      model: "deepseek/deepseek-v4.1-flash-1214",
      choices: [
        {
          index: 0,
          finish_reason: "stop",
          message: { content: JSON.stringify(fixtures.shift()) },
        },
      ],
      usage: {
        cost: 0.00043541616,
        prompt_tokens: 3210,
        completion_tokens: 128,
        total_tokens: 3338,
      },
    });
  });
  const runId = crypto.randomUUID();
  const stream = await a.post(p + "/generate", {
    detail: "draft",
    runId,
    prompt: "A bevelled mounting plate",
  });
  expect(stream.headers["content-type"]).toMatch(/text\/event-stream/);
  expect(stream.body, stream.body.slice(-450)).toContain("event: done");
  expect(stream.body).toContain("event: refining");
  const replay = await a.get(p + "/runs/" + runId + "?after=1");
  expect(replay.statusCode).toBe(200);
  expect(replay.body).toBe(stream.body.slice(stream.body.indexOf("id: 2\n")));
  expect((await (await user()).get(p + "/runs/" + runId)).statusCode).toBe(404);
  expect(requests).toHaveLength(3);
  expect(requests[1]).toContain("unknown function");
  expect(requests[2]).toContain("data:image/png;base64,iVBOR");
  expect((await a.get("/api/usage")).json().promptTokens).toBe(9630);
  const db = new Database(join(dir, "forgen.db"), { readonly: true });
  expect(db.prepare("SELECT count(*) n FROM candidates").get()).toEqual({
    n: 1,
  });
  db.close();
  const instruction = {
    instruction: "Widen the plate",
    part: "plate",
    parameters: { w: 50 },
  };
  const propose = async () => {
    const result = await a.post(p + "/edit", instruction);
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json().diff).toContain("+w = 50");
    return p + "/proposals/" + result.json().id;
  };
  const first = await propose();
  expect((await a.get(first + "/preview")).statusCode).toBe(200);
  expect((await a.post(first + "/reject")).statusCode).toBe(204);
  expect((await a.post(first + "/accept")).statusCode).toBe(404);
  expect((await a.get(p + "/versions")).json()).toHaveLength(1);
  const second = await propose();
  const accepted = await a.post(second + "/accept");
  expect(accepted.statusCode, accepted.body).toBe(201);
  expect(accepted.json().origin).toBe("ai-edit");
  expect((await a.get(p + "/versions")).json()).toHaveLength(2);
});
it.each([true, false])(
  "keeps failed edits out of history and bounds requests (repeated edit %s)",
  async (repeat) => {
    let attempt = 0;
    await boot({ GENERATIONS_PER_HOUR: "1" });
    const a = await user(),
      p = root + "/" + (await a.post(root, { name: "Test" })).json().id;
    const version = (await a.post(p + "/versions", { script })).json();
    const provider = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  parameters: {},
                  checks: [],
                  edits: [
                    {
                      line: 3,
                      remove: 1,
                      text: "plate = boox(" + (repeat ? 3 : ++attempt) + ")",
                    },
                  ],
                }),
              },
            },
          ],
          usage: {
            cost: 0.00043541616,
            prompt_tokens: 2100,
            completion_tokens: 78,
          },
        }),
      );
    expect(
      (await a.post(p + "/edit", { instruction: "Make a wider plate" }))
        .statusCode,
    ).toBe(422);
    expect(provider).toHaveBeenCalledTimes(repeat ? 2 : 5);
    expect((await a.get(p)).json().head).toBe(version.id);
    expect((await a.get(p + "/versions")).json()).toHaveLength(1);
    expect(
      (await a.post(p + "/edit", { instruction: "Try again" })).statusCode,
    ).toBe(429);
  },
);
it("rechecks a visual correction, then rejects an edit based on an outdated version", async () => {
  await boot();
  const a = await user(),
    p = root + "/" + (await a.post(root, { name: "Fixture" })).json().id;
  const edits = [{ line: 1, remove: 1, text: "w = 54" }];
  const replies = [
    { script },
    { approved: false, edits },
    { approved: true, edits: [] },
    { parameters: { w: 56 }, edits: [], checks: [] },
    { approved: true, missing: [], edits: [] },
  ];
  const provider = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({
      choices: [{ message: { content: JSON.stringify(replies.shift()) } }],
      usage: {
        cost: 0.00043541616,
        prompt_tokens: 5115,
        completion_tokens: 92,
      },
    }),
  );
  const result = await a.post(p + "/generate", {
    detail: "draft",
    prompt: "Plate, 54 mm wide",
  });
  expect(result.body).toContain("event: done");
  expect(provider).toHaveBeenCalledTimes(3);
  const first = (await a.get(p)).json().head;
  expect(
    (await a.get(p + "/versions/" + first)).json().stats.size[0],
  ).toBeCloseTo(54);
  const proposed = await a.post(p + "/edit", {
    instruction: "Make it 56 mm wide",
  });
  expect(proposed.statusCode).toBe(200);
  const fresh = await a.post(p + "/versions", { script, parentId: first });
  expect(
    (await a.post(p + "/proposals/" + proposed.json().id + "/accept"))
      .statusCode,
  ).toBe(409);
  expect((await a.get(p)).json().head).toBe(fresh.json().id);
});

it("rejects invalid image containers before billing and stops on invalid provider envelopes", async () => {
  await boot();
  const a = await user(),
    p = root + "/" + (await a.post(root, { name: "Desk" })).json().id;
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async () => new Response("{"));
  const png = readFileSync("packages/library/previews/rangefinder.png");
  const generate = (bytes: Buffer, mime = "png") =>
    a.post(p + "/generate", {
      detail: "draft",
      prompt: "A camera",
      image: "data:image/" + mime + ";base64," + bytes.toString("base64"),
    });
  const large = Buffer.from(png);
  large.writeUInt32BE(100000, 16);
  for (const image of [large, png.subarray(0, 36), Buffer.alloc(2097153)])
    expect((await generate(image)).statusCode).toBe(400);
  expect((await generate(png, "jpeg")).statusCode).toBe(400);
  expect(provider).not.toHaveBeenCalled();
  expect((await generate(png)).body).toContain("event: failed");
  expect(provider).toHaveBeenCalledTimes(1);
  expect(provider.mock.calls[0][1]?.redirect).toBe("error");
  expect((await a.get("/api/usage")).json().daily).toBeGreaterThan(0);
});
it("cancels provider work when its project is deleted", async () => {
  await boot();
  const a = await user(),
    p = root + "/" + (await a.post(root, { name: "Study" })).json().id;
  let notify!: (signal: AbortSignal) => void;
  const started = new Promise<AbortSignal>((resolve) => {
    notify = resolve;
  });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, opts) => {
    const signal = opts!.signal!;
    notify(signal);
    return new Promise<Response>((_, reject) =>
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      }),
    );
  });
  const pending = a
    .post(p + "/generate", {
      detail: "draft",
      prompt: "A speaker",
      runId: crypto.randomUUID(),
    })
    .then((r) => r.statusCode);
  const signal = await started;
  expect((await a.send("DELETE", p)).statusCode).toBe(204);
  expect(signal.aborted).toBe(true);
  await pending;
  expect((await a.get(p)).statusCode).toBe(404);
});
it("removes a written preview after proposal storage fails", async () => {
  await boot();
  const a = await user(),
    p = root + "/" + (await a.post(root, { name: "Mount" })).json().id;
  expect((await a.post(p + "/versions", { script })).statusCode).toBe(201);
  const db = new Database(join(dir, "forgen.db"));
  try {
    db.exec(
      "CREATE TRIGGER reject_insert BEFORE INSERT ON proposals BEGIN SELECT RAISE(ABORT, 'storage failure'); END;",
    );
  } finally {
    db.close();
  }
  const previews = () =>
    readdirSync(join(dir, "assets"), { recursive: true }).filter((f) =>
      String(f).endsWith(".png"),
    );
  const prior = previews();
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (_url, opts) =>
      Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify(
                String(opts?.body).includes("Inspect the last image")
                  ? { approved: true, missing: [], edits: [] }
                  : { parameters: { w: 50 }, edits: [], checks: [] },
              ),
            },
          },
        ],
        usage: {
          cost: 0.00043541616,
          prompt_tokens: 100,
          completion_tokens: 100,
        },
      }),
    );
  expect(
    (await a.post(p + "/edit", { instruction: "Widen to 50 mm" })).statusCode,
  ).toBe(500);
  expect(provider).toHaveBeenCalledTimes(2);
  expect(previews()).toEqual(prior);
});
it("runs overlapping workflows for separate accounts without sharing a spec lease", async () => {
  await boot();
  const users = [await user(), await user(), await user()];
  const projects = await Promise.all(
    users.map(
      async (a) =>
        root + "/" + (await a.post(root, { name: "Plate" })).json().id,
    ),
  );
  const provider = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (_url, opts) => {
      await new Promise((resolve) => setTimeout(resolve, 15));
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify(
                String(opts?.body).includes("Inspect the last image")
                  ? { approved: true, edits: [] }
                  : { script },
              ),
            },
          },
        ],
        usage: {
          cost: 0.00043541616,
          prompt_tokens: 100,
          completion_tokens: 100,
        },
      });
    });
  const outcomes = await Promise.all(
    users.map((a, i) =>
      a.post(projects[i] + "/generate", {
        detail: "draft",
        prompt: "Create a small plate",
      }),
    ),
  );
  for (const result of outcomes) expect(result.body).toContain("event: done");
  expect(provider).toHaveBeenCalledTimes(6);
  for (const a of users)
    expect((await a.get("/api/usage")).json().promptTokens).toBe(200);
});

type Turn = { payload: unknown; finish?: string; cost?: number };
async function generateTurns(turns: Turn[], prompt = "A small plate") {
  await boot();
  const a = await user();
  const p = root + "/" + (await a.post(root, { name: "Bench" })).json().id;
  const requests: {
    max_tokens: number;
    reasoning: { max_tokens?: number; enabled?: boolean };
    messages: { content: { text: string }[] }[];
    usage: { include: boolean };
  }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, options) => {
    requests.push(JSON.parse(String(options?.body)));
    const turn = turns[requests.length - 1];
    if (!turn) throw Error("Unexpected provider request");
    return Response.json({
      choices: [
        {
          finish_reason: turn.finish ?? "stop",
          message: {
            content:
              turn.payload === null
                ? null
                : typeof turn.payload === "string"
                  ? turn.payload
                  : JSON.stringify(turn.payload),
          },
        },
      ],
      usage: {
        prompt_tokens: 500,
        completion_tokens: turn.finish === "length" ? 8192 : 100,
        cost: turn.cost ?? 0.0002,
      },
    });
  });
  const run = await a.post(p + "/generate", { detail: "draft", prompt });
  const event = run.body
    .split("\n")
    .filter((l) => l.startsWith("data: "))
    .at(-1);
  if (!event) throw Error("Missing event");
  const last = JSON.parse(event.slice(6));
  return {
    requests,
    last,
    usage: (await a.get("/api/usage")).json(),
    versions: (await a.get(p + "/versions")).json(),
  };
}
it("retries reasoning exhaustion once with reasoning off and meters both attempts plus review", async () => {
  const { requests, last, usage } = await generateTurns([
    { payload: null, finish: "length", cost: 0.00043541616 },
    { payload: { script }, cost: 0.000159587 },
    { payload: { approved: true }, cost: 0 },
  ]);
  expect(last.step).toBe("done");
  expect(requests).toHaveLength(3);
  expect(requests[0].max_tokens).toBeGreaterThan(8192);
  expect(requests[0].reasoning.max_tokens).toBeLessThan(2048);
  expect(requests[1].reasoning.enabled).toBe(false);
  expect(requests[1].max_tokens).toBeGreaterThan(requests[0].max_tokens);
  expect(requests.every((r) => r.usage.include)).toBe(true);
  expect(usage.daily).toBeCloseTo(0.00059500316, 12);
  expect(usage.completionTokens).toBe(8392);
  expect(usage.unpriced).toBe(0);
});
it("bounds empty and truncated retries and never evaluates partial output", async () => {
  const { requests, last, versions } = await generateTurns([
    { payload: null },
    { payload: { script }, finish: "length" },
  ]);
  expect(requests).toHaveLength(2);
  expect(last.step).toBe("failed");
  expect(last.error).toContain("complete answer");
  expect(versions).toHaveLength(0);
});
it("repairs the material, sweep and standalone list failures from the lamp run in sequence", async () => {
  const lamp = JSON.parse(
    readFileSync("packages/library/entries/brass-desk-lamp.json", "utf8"),
  );
  const lines = lamp.script.trim().split("\n");
  const tube = lines.splice(
    lines.findIndex((l: string) => l.startsWith("cable =")),
    1,
  )[0];
  lines.splice(6, 0, 'brass = mat("brass",color=(0.78,0.60,0.24))');
  while (lines.length < 36) lines.push("");
  lines.push(
    "cord = tube([(0,0,0),(0,0,-2),(10,0,-2)],r=3)",
    "",
    "[base,shade,bulb]",
  );
  const edit = (line: number, text: string) => ({
    edits: [{ line, remove: 1, text }],
  });
  const { requests, last } = await generateTurns(
    [
      { payload: { script: lines.join("\n") } },
      { payload: edit(7, "# Brass is applied to the solids.") },
      { payload: edit(37, tube) },
      { payload: edit(39, "") },
      { payload: edit(37, tube) },
    ],
    lamp.prompt,
  );
  expect(requests).toHaveLength(5);
  const text = requests.map((r) => r.messages[1].content[0].text);
  expect(text[1]).toContain("line 7: mat(): expected mesh");
  expect(text[1]).toContain("7 brass = mat(");
  expect(text[2]).toContain("line 37: tube()");
  expect(text[2]).toContain("too short for the miter joints");
  expect(text[3]).toContain("line 39: standalone mesh list");
  expect(text[4]).toContain('"approved":true');
  expect(last.step).toBe("done");
  expect(last.version.stats.watertight).toBe(true);
  expect(last.version.script).toContain(tube);
});
it("keeps the best checked solid if later geometry breaks and no new fix is supplied", async () => {
  const bad = { edits: [{ line: 3, remove: 1, text: "plate = boox(5)" }] };
  const { requests, last, versions } = await generateTurns([
    { payload: { script } },
    { payload: bad },
    { payload: bad },
  ]);
  expect(requests).toHaveLength(3);
  expect(requests[2].messages[1].content[0].text).toContain("; fix:");
  expect(last.version.script).toBe(script);
  expect(versions).toHaveLength(1);
});
it("returns the latest equally clean solid when all five reviews request more work", async () => {
  const changes = Array.from({ length: 5 }, (_, i) => ({
    payload: {
      approved: false,
      edits: [{ line: 1, remove: 1, text: "w = " + (41 + i) }],
    },
  }));
  const { last, requests } = await generateTurns([
    { payload: { script } },
    ...changes,
  ]);
  expect(requests).toHaveLength(6);
  expect(last.step).toBe("done");
  expect(last.version.script).toMatch(/^w = 44/);
  expect(last.version.stats.watertight).toBe(true);
});
it("retains a valid result when review is truncated twice", async () => {
  const { requests, last } = await generateTurns([
    { payload: { script } },
    { payload: null, finish: "length" },
    { payload: '{"edits":[', finish: "length" },
  ]);
  expect(requests).toHaveLength(3);
  expect(last.version.script).toBe(script);
});
it("authenticates locally signed sessions, refuses invalid claims and exposes no legacy routes", async () => {
  const lookup = vi.fn(localUser);
  await boot({}, lookup);
  const send = (token: string) =>
    app.inject({
      url: root,
      headers: { origin, authorization: "Bearer " + token },
    });
  for (const token of [
    localIssuer().token("user_a"),
    issuer.token("user_a", { exp: 1 }),
    issuer.token("user_a", { azp: "https://other.example" }),
    issuer.token("user_a", { iss: "https://wrong.example" }),
    issuer.token("user_a", { sid: null }),
    "invalid",
  ]) {
    const denied = await send(token);
    expect(denied.statusCode).toBe(401);
    expect(denied.body).not.toContain(token);
  }
  expect(lookup).not.toHaveBeenCalled();
  const ok = await send(issuer.token("user_a"));
  expect(ok.statusCode, ok.body).toBe(200);
  expect(ok.headers["set-cookie"]).toBeUndefined();
  expect(ok.headers["access-control-allow-origin"]).toBe(origin);
  for (const action of [
    "login",
    "register",
    "logout",
    "forgot",
    "reset",
    "password",
    "resend",
    "verify",
    "session",
    "status",
  ]) {
    const res = await app.inject({
      method: ["session", "status"].includes(action) ? "GET" : "POST",
      url: "/api/auth/" + action,
    });
    expect(res.statusCode, action).toBe(404);
  }
});
it("requires a verified primary address, coalesces first requests and refuses conflicting links", async () => {
  const lookup = vi.fn(async (id: string) => {
    const u = await localUser(id);
    u.emailAddresses[0].emailAddress = "shared@example.org";
    if (id === "user_unverified") {
      u.emailAddresses[0].verification.status = "unverified";
      u.emailAddresses.push({
        id: "other",
        emailAddress: "another@example.org",
        verification: { status: "verified" },
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
    return u;
  });
  await boot({}, lookup);
  expect((await (await user("user_unverified")).get(root)).statusCode).toBe(
    403,
  );
  lookup.mockClear();
  const a = await user("user_first");
  const replies = await Promise.all(
    Array.from({ length: 6 }, () => a.get(root)),
  );
  expect(replies.every((r) => r.statusCode === 200)).toBe(true);
  expect((await a.get(root)).statusCode).toBe(200);
  expect(lookup).toHaveBeenCalledTimes(1);
  expect((await (await user("user_second")).get(root)).statusCode).toBe(409);
});
it("upgrades a 0.1.1 database and retains the original project, version and spend owner", async () => {
  const id = crypto.randomUUID(),
    project = crypto.randomUUID(),
    version = crypto.randomUUID();
  await boot({}, localUser, (db) => {
    db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,hash TEXT NOT NULL,verified INTEGER NOT NULL);
    CREATE TABLE sessions(hash TEXT PRIMARY KEY,owner TEXT REFERENCES users(id),expires INTEGER NOT NULL);
    CREATE TABLE tokens(hash TEXT PRIMARY KEY,owner TEXT REFERENCES users(id),kind TEXT,expires INTEGER,UNIQUE(owner,kind));
    CREATE TABLE projects(id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,head TEXT,createdAt INTEGER NOT NULL,UNIQUE(owner,id));
    CREATE TABLE versions(id TEXT PRIMARY KEY,owner TEXT,projectId TEXT,parentId TEXT,origin TEXT,label TEXT,createdAt INTEGER,script TEXT,metadata TEXT,stats TEXT,glb TEXT,preview TEXT,FOREIGN KEY(owner,projectId) REFERENCES projects(owner,id));
    CREATE TABLE calls(id TEXT PRIMARY KEY,owner TEXT,stamp INTEGER,input INTEGER,output INTEGER,cost INTEGER NOT NULL,billed_pico INTEGER);`);
    db.prepare("INSERT INTO users VALUES(?,?,?,1)").run(
      id,
      "user_original@example.org",
      "obsolete",
    );
    db.prepare("INSERT INTO sessions VALUES('old',?,1)").run(id);
    db.prepare("INSERT INTO tokens VALUES('old',?,'reset',1)").run(id);
    db.prepare("INSERT INTO projects VALUES(?,?,'Lens',?,1)").run(
      project,
      id,
      version,
    );
    db.prepare(
      "INSERT INTO versions VALUES(?,?,?,NULL,'manual','Lens',1,?,'{}','{}','mesh','preview')",
    ).run(version, id, project, script);
    db.prepare("INSERT INTO calls VALUES('call',?,?,100,20,1,1000)").run(
      id,
      Date.now(),
    );
  });
  const a = await user("user_original");
  expect((await a.get(root + "/" + project)).json().head).toBe(version);
  expect(
    (await a.get(root + "/" + project + "/versions/" + version)).json().script,
  ).toBe(script);
  expect((await a.get("/api/usage")).json().promptTokens).toBe(100);
  const db = new Database(join(dir, "forgen.db"), { readonly: true });
  try {
    expect(db.prepare("SELECT * FROM users").all()).toEqual([
      { id, email: "user_original@example.org", clerk_id: "user_original" },
    ]);
    expect(
      db
        .prepare(
          "SELECT name FROM sqlite_master WHERE name IN ('tokens','sessions')",
        )
        .all(),
    ).toEqual([]);
    expect(db.pragma("foreign_key_check")).toEqual([]);
  } finally {
    db.close();
  }
});

it.each([true, false])(
  "enforces telescope length even when the model contradicts it and checks actual finder geometry (added %s)",
  async (added) => {
    await boot();
    const a = await user(),
      p = root + "/" + (await a.post(root, { name: "Optics" })).json().id;
    const original =
      'tube_len = 210  # @param tube_len mm 120..250 "Optical tube length" step=1\nunits("mm")\nbarrel = cyl(20,tube_len) | rot(0,90,0)';
    const saved = await a.post(p + "/versions", { script: original });
    expect(saved.statusCode, saved.body).toBe(201);
    const plan = {
      parameters: added ? { tube_len: 210 } : {},
      edits: added
        ? [
            {
              line: 4,
              remove: 0,
              text: "finder = cyl(4,45) | rot(0,90,0) | move(12,0,24)",
            },
          ]
        : [],
      checks: [
        { type: "parameter", name: "tube_len", value: 210 },
        { type: "part", name: "finder" },
        { type: "bounds", axis: "x", direction: "increase" },
      ],
    };
    const provider = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_url, opts) => {
        const text = JSON.parse(String(opts?.body)).messages[1].content[0].text;
        const answer = text.includes("Inspect the last image")
          ? { approved: true, missing: [], edits: [] }
          : plan;
        return Response.json({
          choices: [{ message: { content: JSON.stringify(answer) } }],
          usage: { cost: 0.0001 },
        });
      });
    const proposal = await a.post(p + "/edit", {
      instruction:
        "Make the optical tube 25% longer and add a small finder scope on top",
    });
    expect(proposal.statusCode, proposal.body).toBe(200);
    expect(String(provider.mock.calls[0][1]?.body)).toContain(
      "tube_len | Optical tube length | 210 mm | 120..250",
    );
    const data = proposal.json();
    expect(data.script).toContain("tube_len = 262.5");
    expect(data.stats.size[0]).toBeCloseTo(262.5);
    expect(data.checks).toEqual(
      expect.arrayContaining([
        { label: "Add finder", applied: added },
        { label: "Optical tube length = 262.5 mm", applied: true },
        { label: "Increase X extent", applied: true },
      ]),
    );
    expect((await a.get(p)).json().head).toBe(saved.json().id);
  },
);

it("verifies against the configured public JWKS without forwarding secrets or fetching on every request", async () => {
  const { createPublicKey } = await import("node:crypto");
  const url = "https://identity.example.org/keys";
  const key = createPublicKey(issuer.env.CLERK_JWT_KEY).export({
    format: "jwk",
  });
  await boot({
    CLERK_JWT_KEY: "",
    CLERK_SECRET_KEY: crypto.randomUUID(),
    CLERK_JWKS_URL: url,
  });
  const fetchKeys = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
    Response.json({
      keys: [{ ...key, kid: "local", alg: "RS256", use: "sig" }],
    }),
  );
  const a = await user();
  expect((await a.get(root)).statusCode).toBe(200);
  expect((await a.get(root)).statusCode).toBe(200);
  expect(fetchKeys).toHaveBeenCalledTimes(1);
  expect(fetchKeys.mock.calls[0][0]).toBe(url);
  expect(fetchKeys.mock.calls[0][1]?.headers).toBeUndefined();
});
const stagedPlan = {
  units: "mm",
  dimensions: [40, 30, 9],
  materials: ["metal"],
  parts: ["plate", "knob"].map((name) => ({
    name,
    role: name,
    bounds: [
      [0, 0, 0],
      [40, 30, 9],
    ],
    features: ["edge"],
  })),
};
function stagedProvider(handler: (text: string) => unknown, charge = 0.0001) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(async (_, options) => {
      const text = JSON.parse(String(options?.body)).messages[1].content[0]
        .text;
      const value =
        handler(text) ??
        (text.includes("PLAN.")
          ? stagedPlan
          : text.includes("BLOCKOUT.")
            ? { script: script + "\nknob=cyl(2,5,z0=2)" }
            : { edits: [], approved: true });
      return Response.json({
        choices: [{ message: { content: JSON.stringify(value) } }],
        usage: { cost: charge, prompt_tokens: 500, completion_tokens: 100 },
      });
    });
}
it("isolates concurrent part edits, drops the crossing patch and retains its valid neighbor", async () => {
  await boot();
  const a = await user(),
    p = root + "/" + (await a.post(root, { name: "Dial" })).json().id;
  let failed = 0;
  stagedProvider((text) => {
    if (text.includes("DETAIL.")) {
      if (text.includes("Only lines 3")) {
        failed++;
        return { edits: [{ line: 4, remove: 1, text: "knob=box(1,1,1)" }] };
      }
      return {
        edits: [
          {
            line: 4,
            remove: 1,
            text: "knob=cyl(2,5,z0=2) | bevel(top_rim,0.3,3)",
          },
        ],
      };
    }
  });
  const res = await a.post(p + "/generate", {
    prompt: "A control plate",
    detail: "high",
    kind: "engineering",
  });
  expect(res.body).toContain("event: pass-dropped");
  expect(failed).toBe(3);
  expect(res.body).toContain("bevel(top_rim,0.3,3)");
  expect(res.body).not.toContain("knob=box");
  expect(res.body).toContain("event: done");
});
it("keeps a valid blockout at the run ceiling and enforces MAX_DETAIL", async () => {
  await boot({ MAX_DETAIL: "high" });
  const a = await user(),
    p = root + "/" + (await a.post(root, { name: "Dial" })).json().id;
  const calls = stagedProvider(() => undefined, 0.0075);
  expect(
    (await a.post(p + "/generate", { prompt: "Plate", detail: "ultra" }))
      .statusCode,
  ).toBe(422);
  const run = await a.post(p + "/generate", { prompt: "Plate" });
  expect(run.body).toContain("event: done");
  expect(run.body).toContain('"detail":"standard"');
  expect(calls).toHaveBeenCalledTimes(2);
});
it("cancels the owner’s active generation without creating a version", async () => {
  await boot();
  const a = await user(),
    p = root + "/" + (await a.post(root, { name: "Dial" })).json().id;
  let start!: () => void;
  const ready = new Promise<void>((resolve) => {
    start = resolve;
  });
  vi.spyOn(globalThis, "fetch").mockImplementation(
    async (_, opts) =>
      new Promise<Response>((_, reject) => {
        opts?.signal?.addEventListener(
          "abort",
          () => reject(Error("cancelled")),
          { once: true },
        );
        start();
      }),
  );
  const runId = crypto.randomUUID(),
    run = a
      .post(p + "/generate", { prompt: "Dial", runId })
      .then((r) => r.body);
  await ready;
  expect((await a.send("DELETE", p + "/runs/" + runId)).statusCode).toBe(204);
  expect(await run).toContain("cancelled");
  expect((await a.get(p + "/versions")).json()).toEqual([]);
});
it("exports the stored full GLB even when a lighter mesh opens in the studio", async () => {
  await boot();
  const owner = await user(),
    other = await user(),
    p = root + "/" + (await owner.post(root, { name: "Hill" })).json().id;
  const saved = await owner.post(p + "/versions", {
    kind: "landscape",
    detail: "standard",
    script: "extent=120\nlandscape(size=extent,seed=15,scatter=0.2)",
  });
  expect(saved.statusCode, saved.body).toBe(201);
  const v = saved.json<Version>();
  expect(v.metadata.lod).toBe(true);
  const lod = v.glb.replace(/glb$/, "lod");
  expect((await other.get(lod)).statusCode).toBe(404);
  const full = (await owner.get(v.glb)).rawPayload;
  expect((await owner.get(lod)).rawPayload.length).toBeLessThan(full.length);
  let job = (await owner.post(p + "/export", { format: "glb" })).json();
  for (let i = 0; i < 100 && !job.download; i++) {
    await new Promise((r) => setTimeout(r, 20));
    job = (await owner.get(p + "/exports/" + job.id)).json();
  }
  expect((await owner.get(job.download)).rawPayload.equals(full)).toBe(true);
});
it("raises macro resolution via a proposal without changing the saved head until accepted", async () => {
  await boot();
  const a = await user(),
    p = root + "/" + (await a.post(root, { name: "Control" })).json().id;
  const before = (
    await a.post(p + "/versions", {
      script: 'r=12\nunits("mm")\nknob=trim_ring(r,2)',
      kind: "engineering",
      detail: "draft",
    })
  ).json<Version>();
  stagedProvider(() => undefined);
  const offer = await a.post(p + "/edit", {
    instruction: "Add detail",
    detail: "standard",
  });
  expect(offer.statusCode, offer.body).toBe(200);
  expect(offer.json().stats.tris).toBeGreaterThan(before.stats.tris);
  expect((await a.get(p + "/versions")).json()).toHaveLength(1);
  const saved = await a.post(p + "/proposals/" + offer.json().id + "/accept");
  expect(saved.json().metadata).toMatchObject({
    detail: "standard",
    kind: "engineering",
  });
});
