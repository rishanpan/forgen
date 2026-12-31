import { suites } from "./suites.mjs";
import { parseArgs } from "node:util";
import { lab, cases as core, report } from "./lab.mjs";
const { values } = parseArgs({
  options: {
    offline: { type: "boolean" },
    live: { type: "boolean" },
    suite: { type: "string", default: "core" },
    limit: { type: "string" },
    budget: { type: "string" },
    detail: { type: "string" },
  },
});
const suite = values.suite,
  limit = Number(values.limit ?? 100),
  budget = Number(values.budget ?? Infinity);
const detail =
  values.detail ??
  (suite === "realism"
    ? "ultra"
    : ["game", "detail", "terrain", "space"].includes(suite)
      ? "high"
      : "standard");
if (
  !Object.hasOwn({ ...suites, core }, suite) ||
  !Number.isSafeInteger(limit) ||
  limit < 1 ||
  !(budget > 0) ||
  !["draft", "standard", "high", "ultra", "extreme"].includes(detail)
)
  throw Error("Invalid suite, detail, limit or budget");
const cases = { ...suites, core }[suite].slice(0, limit);
let spent = 0;
const offline = process.argv.includes("--offline");
const required = process.argv.includes("--live");
const live = !!process.env.OPENROUTER_API_KEY?.trim() && !offline;
if (required && !live) {
  console.error(
    "Live evaluation requires OPENROUTER_API_KEY. Use pnpm evaluate --offline for fixture checks.",
  );
  process.exit(2);
}
const mode = live ? "live" : "offline";
console.log(
  live
    ? "Live evaluation. Provider charges apply."
    : "Offline fixtures only. No model quality or pricing measured.",
);
const usd = (value) => Number(value.toFixed(12));
await lab(live, async (account, c) => {
  const user = await account(),
    results = [];
  const data = {
    mode,
    suite,
    detail,
    model: live ? c.LLM_MODEL : null,
    critiqueModel: live ? c.CRITIQUE_MODEL || c.LLM_MODEL : null,
    started: new Date().toISOString(),
    targetPercent: 90,
    total: cases.length,
    results,
  };
  for (const test of cases) {
    if (budget - spent <= 1e-9) break;
    const level =
      values.detail ?? (test.id === "scarlet-midship" ? "ultra" : detail);
    const before = await user.usage();
    const start = performance.now();
    let peak = process.memoryUsage.rss();
    const timer = setInterval(
      () => (peak = Math.max(peak, process.memoryUsage.rss())),
      15,
    );
    let outcome;
    try {
      outcome = await user.generate(test, level, Math.min(1, budget - spent));
      if (outcome.success) {
        outcome.exports = [];
        if (suite === "realism") {
          outcome.audit = await user.capture(outcome.version, test.id);
          if (outcome.audit.score !== 100)
            throw Error("Geometry or material regression");
        }
        if (suite === "game") {
          const terrain = test.category === "landscape";
          outcome.exports.push(
            await user.export(outcome.path, terrain ? "zip" : "glb", {
              resolution: 513,
              budget: 20000,
              pivot: "base",
              merge: test.id === "field-radio",
            }),
          );
        } else
          for (const format of suite === "realism" ? ["glb"] : ["glb", "stl"])
            outcome.exports.push(await user.export(outcome.path, format));
      }
    } catch (e) {
      outcome = {
        iterations: 0,
        watertight: null,
        ...outcome,
        success: false,
        error: e.message,
      };
    }
    clearInterval(timer);
    const after = await user.usage();
    const charge = usd(
      after.billed - before.billed + after.estimated - before.estimated,
    );
    spent += charge;
    if (live && after.promptTokens < before.promptTokens)
      throw Error(
        "UTC billing month changed during evaluation. Rerun for consistent totals.",
      );
    const row = {
      id: test.id,
      category: test.category,
      audit: outcome.audit,
      detail: level,
      durationMs: Math.round(performance.now() - start),
      peakMiB: +(peak / 1048576).toFixed(1),
      triangles: outcome.triangles ?? 0,
      parts: outcome.parts ?? 0,
      stages: outcome.stages ?? [],
      droppedDetailPasses: outcome.dropped ?? 0,
      changes: outcome.changes,
      exports: outcome.exports ?? [],
      fixtureCostUSD: live ? undefined : charge,
      prompt: test.prompt,
      success: outcome.success,
      watertight: outcome.watertight,
      iterations: outcome.iterations,
      error: outcome.error,
      costUSD: live ? usd(after.billed - before.billed) : null,
      unpricedCalls: live ? after.unpriced - before.unpriced : null,
      promptTokens: live ? after.promptTokens - before.promptTokens : null,
      completionTokens: live
        ? after.completionTokens - before.completionTokens
        : null,
    };
    results.push(row);
    data.successful = results.filter((r) => r.success).length;
    data.watertight = results.filter((r) => r.success && r.watertight).length;
    data.successRatePercent = (100 * data.successful) / results.length;
    data.watertightRatePercent = (100 * data.watertight) / results.length;
    data.costUSD = live
      ? usd(results.reduce((sum, r) => sum + r.costUSD, 0))
      : null;
    data.unpricedCalls = live
      ? results.reduce((sum, r) => sum + r.unpricedCalls, 0)
      : null;
    data.targetMet =
      live && results.length === cases.length
        ? data.watertightRatePercent >= data.targetPercent
        : null;
    report("evaluation-" + mode + (suite === "core" ? "" : "-" + suite), data);
    if (!outcome.success && outcome.error?.includes("ceiling") && values.budget)
      break;
    console.log(
      results.length,
      test.id,
      row.success ? "passed" : row.error || "failed",
      row.iterations,
      "checks",
      live ? "USD " + row.costUSD : "",
    );
  }
  console.log(
    mode,
    data.successRatePercent + "% successful",
    (data.watertight ?? 0) + "/" + results.length + " watertight",
    live
      ? "USD " +
          data.costUSD +
          " billed, " +
          data.unpricedCalls +
          " unpriced calls"
      : "",
  );
  if (
    live
      ? !data.targetMet || data.unpricedCalls
      : !results.length ||
        data.watertight !== results.length ||
        data.successful !== results.length
  )
    process.exitCode = 1;
});
