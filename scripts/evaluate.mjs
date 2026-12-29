import { lab, cases, report } from "./lab.mjs";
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
    model: live ? c.LLM_MODEL : null,
    started: new Date().toISOString(),
    targetPercent: 90,
    total: cases.length,
    results,
  };
  for (const test of cases) {
    const before = await user.usage();
    let outcome;
    try {
      outcome = await user.generate(test);
    } catch (e) {
      outcome = {
        success: false,
        iterations: 0,
        watertight: null,
        error: e.message,
      };
    }
    const after = await user.usage();
    if (live && after.promptTokens < before.promptTokens)
      throw Error(
        "UTC billing month changed during evaluation. Rerun for consistent totals.",
      );
    const row = {
      category: test.category,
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
    report("evaluation-" + mode, data);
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
    data.watertight + "/" + cases.length + " watertight",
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
      : data.watertight !== cases.length
  )
    process.exitCode = 1;
});
