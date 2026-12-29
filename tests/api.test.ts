import { afterEach, expect, it, vi } from "vitest";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, readFileSync, readdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { createServer } from "../apps/server/src/server";
import { config } from "../apps/server/src/config";
import { digest, randomToken } from "../apps/server/src/auth";
import type { FastifyInstance } from "fastify";
import Database from "better-sqlite3";
import type { Version } from "../packages/shared/src/index";
let app: FastifyInstance;
let dir: string;
const origin = "https://forgen-studio.netlify.app";
async function boot(overrides: Record<string, string> = {}) {
  dir = mkdtempSync(join(tmpdir(), "forgen-"));
  app = await createServer(
    config({
      NODE_ENV: "test",
      DATA_DIR: dir,
      WEB_ORIGIN: origin,
      SESSION_SECRET: randomToken(),
      OPENROUTER_API_KEY: randomToken(),
      ...overrides,
    }),
    resolve("dist/library"),
  );
  await app.ready();
}
afterEach(async () => {
  vi.restoreAllMocks();
  await app?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
});
async function user() {
  const body = {
    email: randomToken().slice(0, 15).replace(/[-_]/g, "a") + "@example.org",
    password: randomToken(),
  };
  const registered = await app.inject({
    method: "POST",
    url: "/api/auth/register",
    headers: { origin },
    payload: body,
  });
  expect(registered.statusCode, registered.body).toBe(201);
  expect(registered.headers["set-cookie"]).toMatch(
    /HttpOnly.*Secure.*SameSite=None/,
  );
  const login = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    headers: { origin },
    payload: body,
  });
  expect(login.statusCode, login.body).toBe(200);
  const cookie = login.cookies[0].name + "=" + login.cookies[0].value;
  const headers = { origin, cookie, "x-csrf-token": login.json().csrf };
  const send = (
    method: "POST" | "PATCH" | "DELETE" | "GET",
    url: string,
    payload?: Record<string, unknown>,
  ) => app.inject({ method, url, payload, headers });
  return {
    send,
    credentials: body,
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
    headers: { origin, cookie: a.headers.cookie },
    payload: { name: "Demo" },
  });
  expect(noToken.statusCode).toBe(403);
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
  expect((await a.post("/api/auth/logout")).statusCode).toBe(200);
  expect((await a.get(root)).statusCode).toBe(401);
});
it("refuses new calls before streaming on exhausted budgets and throttles API and sign-ins", async () => {
  await boot({ DAILY_USD: "0", REQUESTS_PER_MINUTE: "2", LOGIN_ATTEMPTS: "2" });
  const a = await user();
  const p = root + "/" + (await a.post(root, { name: "Limits" })).json().id;
  const denied = await a.post(p + "/generate", { prompt: "A wheel" });
  expect(denied.statusCode).toBe(429);
  expect(denied.body).toContain("budget");
  expect((await a.get(root)).statusCode).toBe(429);
  expect(
    (
      await app.inject({
        method: "POST",
        url: "/api/auth/login",
        headers: { origin },
        payload: {},
      })
    ).statusCode,
  ).toBe(429);
});
it("runs repair through Mastra, critiques real PNGs, accounts usage and gates proposals", async () => {
  await boot();
  const a = await user(),
    p = root + "/" + (await a.post(root, { name: "Bearing" })).json().id;
  const approve = { approved: true, edits: [] };
  const edit = { edits: [{ line: 1, remove: 1, text: "w = 50" }] };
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
it("consumes a reset token once and invalidates existing sessions", async () => {
  const secret = randomToken();
  await boot({ SESSION_SECRET: secret });
  const a = await user();
  const { id } = (await a.get("/api/auth/session")).json();
  const db = new Database(join(dir, "forgen.db"));
  const token = randomToken();
  try {
    db.prepare("INSERT INTO tokens VALUES(?,?,?,?)").run(
      digest(secret, token),
      id,
      "reset",
      Date.now() + 30000,
    );
  } finally {
    db.close();
  }
  const password = randomToken();
  expect(
    (await a.post("/api/auth/reset", { token, password })).statusCode,
  ).toBe(200);
  expect(
    (await a.post("/api/auth/reset", { token, password })).statusCode,
  ).toBe(400);
  expect((await a.get(root)).statusCode).toBe(401);
  expect((await a.post("/api/auth/login", a.credentials)).statusCode).toBe(401);
  expect(
    (await a.post("/api/auth/login", { ...a.credentials, password }))
      .statusCode,
  ).toBe(200);
});
it("rechecks a visual correction, then rejects an edit based on an outdated version", async () => {
  await boot();
  const a = await user(),
    p = root + "/" + (await a.post(root, { name: "Fixture" })).json().id;
  const edits = [{ line: 1, remove: 1, text: "w = 54" }];
  const replies = [
    { script },
    { approved: false, edits },
    { approved: true, edits: [] },
    { edits: [{ line: 1, remove: 1, text: "w = 56" }] },
    { approved: true, edits: [] },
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
  const result = await a.post(p + "/generate", { prompt: "Plate, 54 mm wide" });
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

it("rotates the session and CSRF token when an account changes its password", async () => {
  await boot();
  const a = await user();
  const password = randomToken();
  expect((await a.get("/api/auth/session")).json().email).toBe(
    a.credentials.email.toLowerCase(),
  );
  expect(
    (await a.post("/api/auth/password", { current: randomToken(), password }))
      .statusCode,
  ).toBe(400);
  const result = await a.post("/api/auth/password", {
    current: a.credentials.password,
    password,
  });
  expect(result.statusCode, result.body).toBe(200);
  expect(result.json().csrf).not.toBe(a.headers["x-csrf-token"]);
  expect((await a.get("/api/auth/session")).statusCode).toBe(401);
  const updated = await app.inject({
    method: "POST",
    url: "/api/auth/login",
    headers: { origin },
    payload: { email: a.credentials.email, password },
  });
  expect(updated.statusCode).toBe(200);
  expect(updated.headers["access-control-allow-origin"]).toBe(origin);
  expect(updated.headers["access-control-allow-credentials"]).toBe("true");
});
it("allows anonymous status without relaxing private routes", async () => {
  await boot();
  const status = await app.inject("/api/auth/status");
  expect(status.statusCode).toBe(200);
  expect(status.json()).toBeNull();
  expect((await app.inject("/api/auth/session")).statusCode).toBe(401);
  const a = await user();
  expect((await a.get("/api/auth/status")).json()).toEqual(
    (await a.get("/api/auth/session")).json(),
  );
});
it("throttles account mail across both recovery routes without revealing membership", async () => {
  await boot({ SMTP_HOST: "localhost", SMTP_FROM: "service@example.org" });
  for (let i = 0; i < 4; i++) {
    const r = await app.inject({
      method: "POST",
      url: "/api/auth/" + (i % 2 ? "forgot" : "resend"),
      headers: { origin },
      payload: { email: "absent@example.org" },
    });
    expect(r.statusCode).toBe(i === 3 ? 429 : 202);
  }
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
    .post(p + "/generate", { prompt: "A speaker", runId: crypto.randomUUID() })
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
                  ? { approved: true, edits: [] }
                  : { edits: [{ line: 1, remove: 1, text: "w = 50" }] },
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
      a.post(projects[i] + "/generate", { prompt: "Create a small plate" }),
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
  const run = await a.post(p + "/generate", { prompt });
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
