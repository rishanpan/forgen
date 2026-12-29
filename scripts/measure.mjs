import { cases, lab, report } from "./lab.mjs";
const mib = (bytes) => +(bytes / 1048576).toFixed(1);
await lab(false, async (account, c) => {
  const phases = [];
  const idle = mib(process.memoryUsage.rss());
  async function sample(name, task) {
    let peak = 0;
    const record = () => {
      peak = Math.max(peak, process.memoryUsage.rss());
    };
    record();
    const timer = setInterval(record, 20);
    try {
      return await task();
    } finally {
      clearInterval(timer);
      record();
      phases.push({
        name,
        peakMiB: mib(peak),
        endMiB: mib(process.memoryUsage.rss()),
      });
    }
  }
  const users = await sample("registration", async () => {
    const users = [];
    for (let i = 0; i < 4; i++) users.push(await account());
    return users;
  });
  const generate = async (i, t) => {
    const r = await users[i].generate(cases[t]);
    if (!r.success) throw Error(r.error || "Generation failed");
    return r.path;
  };
  const base = await sample("warmup", () => generate(3, 0));
  const exports = [];
  for (const [i, group] of [
    [1, 5, 10],
    [3, 6, 16],
    [4, 11, 18],
  ].entries()) {
    const paths = await sample(
      "three generations and one export " + (i + 1),
      async () => {
        const [paths, file] = await Promise.all([
          Promise.all(group.map((t, j) => generate(j, t))),
          users[3].export(base, ["glb", "obj", "stl"][i]),
        ]);
        exports.push(file);
        return paths;
      },
    );
    exports.push(
      ...(await sample("three queued exports " + (i + 1), () =>
        Promise.all(
          paths.map((p, j) => users[j].export(p, ["glb", "stl", "png"][j])),
        ),
      )),
    );
  }
  const peak = mib(process.resourceUsage().maxRSS * 1024);
  const result = {
    runtime: process.version,
    platform: process.platform,
    provider: "offline",
    pool: c.SESSION_POOL,
    idleMiB: idle,
    peakMiB: peak,
    phases,
    exports,
  };
  console.log(JSON.stringify(result));
  report("memory", result);
  if (peak >= 1200) process.exitCode = 1;
});
