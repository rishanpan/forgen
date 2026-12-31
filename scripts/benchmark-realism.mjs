import { spawnSync } from "node:child_process";
import {
  readFileSync,
  existsSync,
  mkdirSync,
  cpSync,
  writeFileSync,
} from "node:fs";
import { parseArgs } from "node:util";
import { suites } from "./suites.mjs";
const { values } = parseArgs({
  options: {
    live: { type: "boolean" },
    suite: { type: "string", default: "realism" },
    budget: { type: "string" },
    limit: { type: "string" },
  },
});
const suite = values.suite,
  budget = Number(values.budget);
if (
  !values.live ||
  !process.env.OPENROUTER_API_KEY?.trim() ||
  !Number.isFinite(budget) ||
  budget <= 0
)
  throw Error(
    "A paid comparison requires --live, OPENROUTER_API_KEY and a positive --budget in USD.",
  );
if (suite !== "core" && !Object.hasOwn(suites, suite))
  throw Error("Select a known evaluation suite");
const models = [
  "deepseek/deepseek-v4.1-flash-1214",
  "deepseek/deepseek-v4.1-flash-1017",
];
const critics = [models[1], "qwen/qwen3.7-flash", "openai/gpt-6-luna"];
const folder = "reports/benchmark-" + Date.now();
mkdirSync(folder, { recursive: true });
const summary = [];
for (const model of models)
  for (const critic of critics) {
    const dir =
      folder + "/" + model.split("-").at(-1) + "-" + critic.split("/").at(-1);
    const name =
      "reports/evaluation-live" +
      (suite === "core" ? "" : "-" + suite) +
      ".json";
    const args = [
      "scripts/evaluate.mjs",
      "--live",
      "--suite",
      suite,
      "--budget",
      String(budget / (models.length * critics.length)),
    ];
    if (values.limit) args.push("--limit", values.limit);
    const run = spawnSync(process.execPath, args, {
      stdio: "inherit",
      env: { ...process.env, LLM_MODEL: model, CRITIQUE_MODEL: critic },
    });
    if (run.status !== 0 || !existsSync(name))
      throw Error(
        "Evaluation interrupted. Check the provider and budget before resuming.",
      );
    const report = JSON.parse(readFileSync(name, "utf8"));
    if (report.model !== model || report.critiqueModel !== critic)
      throw Error("Unexpected model pair");
    mkdirSync(dir);
    cpSync(name, dir + "/results.json");
    if (suite === "realism")
      for (const row of report.results.filter((r) => r.success))
        for (const ext of ["glb", "png"])
          cpSync(
            "reports/realism/" + row.id + "." + ext,
            dir + "/" + row.id + "." + ext,
          );
    summary.push({
      model,
      critic,
      suite,
      tested: report.results.length,
      requested: report.total,
      watertight: report.watertight,
      costUSD: report.costUSD,
      unpricedCalls: report.unpricedCalls,
    });
    writeFileSync(
      folder + "/summary.json",
      JSON.stringify(summary, null, 2) + "\n",
    );
  }
console.table(summary);
