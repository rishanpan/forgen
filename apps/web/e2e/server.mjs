import { fixture } from "../../../scripts/fixtures.mjs";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as http } from "node:http";
import { createHash } from "node:crypto";
import { localIssuer, localUser } from "../../../scripts/local-issuer.mjs";
import { createServer } from "../../../dist/server.js";
import { config } from "../../../dist/config.js";
const origin = "http://localhost:4173";
const issuer = localIssuer(origin);
const dir = mkdtempSync(join(tmpdir(), "forgen-test-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, {
  NODE_ENV: "test",
  WEB_ORIGIN: "http://localhost:4173",
  PORT: "8787",
  DATA_DIR: dir,
  DATABASE_PATH: join(dir, "test.db"),
  ...issuer.env,
  CLERK_SECRET_KEY: "",
  CLERK_JWKS_URL: "",
  OPENROUTER_API_KEY: randomBytes(20).toString("hex"),
});
// Deterministic provider fixtures. Every other request goes through the original transport.
const camera = JSON.parse(
  readFileSync(
    new URL(
      "../../../packages/library/entries/rangefinder.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const live = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (String(input) !== "https://openrouter.ai/api/v1/chat/completions")
    return live(input, init);
  const text = JSON.parse(init.body).messages[1].content[0].text;
  const entry = text.startsWith("Tidal island")
    ? JSON.parse(
        readFileSync(
          new URL(
            "../../../packages/library/entries/tidal-island.json",
            import.meta.url,
          ),
          "utf8",
        ),
      )
    : camera;
  const content =
    text.startsWith("Instruction:") && !text.includes("Inspect the last image")
      ? {
          parameters: { reach: 26 },
          edits: [],
          checks: [{ type: "parameter", name: "reach", value: 26 }],
        }
      : fixture(text, entry);
  return Response.json({
    choices: [
      { message: { content: JSON.stringify(content) }, finish_reason: "stop" },
    ],
    usage: {
      cost: 0.00043541616,
      prompt_tokens: 1290,
      completion_tokens: 4200,
    },
  });
};
const app = await createServer(config(), undefined, localUser);
const signer = http(async (req, res) => {
  if (
    req.method !== "POST" ||
    req.url !== "/__forgen_test_token" ||
    req.headers.origin !== origin
  )
    return res.writeHead(403).end();
  let email = "";
  for await (const chunk of req) email += chunk;
  const id =
    "user_" + createHash("sha256").update(email).digest("hex").slice(0, 32);
  res.writeHead(200, { "Cache-Control": "no-store" }).end(issuer.token(id));
});
signer.listen(8788, "localhost");
await app.listen({ host: "localhost", port: 8787 });
for (const signal of ["SIGTERM", "SIGINT"])
  process.once(signal, async () => {
    signer.close();
    await app.close();
    process.exit(0);
  });
