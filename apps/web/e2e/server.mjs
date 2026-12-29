import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(), "forgen-test-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, {
  NODE_ENV: "test",
  WEB_ORIGIN: "http://localhost:4173",
  PORT: "8787",
  DATA_DIR: dir,
  DATABASE_PATH: join(dir, "test.db"),
  SESSION_SECRET: randomBytes(48).toString("hex"),
  OPENROUTER_API_KEY: randomBytes(20).toString("hex"),
  SMTP_HOST: "",
  SMTP_FROM: "",
  SMTP_USER: "",
  SMTP_PASS: "",
  COOKIE_SAME_SITE: "none",
});
// Deterministic provider fixtures. Every other request goes through the original transport.
const { script } = JSON.parse(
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
  const content = init.body.includes("Inspect the last image")
    ? { approved: true, edits: [] }
    : init.body.includes("Source:")
      ? {
          edits: [
            {
              line: 3,
              remove: 1,
              text: script.split("\n")[2].replace("= 19", "= 26"),
            },
          ],
        }
      : { script };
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
await import("../../../dist/index.js");
