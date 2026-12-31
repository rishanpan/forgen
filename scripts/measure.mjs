import { suites } from "./suites.mjs";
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
  async function heavy(test, level, index) {
    const r = await users[index].generate(test, level);
    if (!r.success) throw Error(r.error || "Heavy run failed");
    for (const format of ["glb", "stl"])
      exports.push(await users[index].export(r.path, format));
    return r.triangles;
  }
  const high = await sample("High rover", () =>
    heavy(suites.detail[0], "high", 0),
  );
  const ultra = await sample("Ultra watershed", () =>
    heavy(suites.terrain[3], "ultra", 1),
  );
  await sample("High and Ultra queued alongside Standard and export", () =>
    Promise.all([
      heavy(suites.detail[0], "high", 0),
      heavy(suites.terrain[3], "ultra", 1),
      generate(2, 0),
      users[3].export(base, "stl"),
    ]),
  );
  const extreme = await sample(
    "Extreme 64-tile world and 2049 heightmap",
    async () => {
      const world = await users[0].generate(suites.terrain[3], "extreme");
      if (!world.success)
        throw Error(world.error || "Extreme generation failed");
      const pack = await users[0].export(world.path, "zip", {
        resolution: 2049,
      });
      if (pack.validated !== 256) throw Error("Incomplete tile set");
      exports.push(pack);
      return pack.counts;
    },
  );
  const peak = mib(process.resourceUsage().maxRSS * 1024);
  const result = {
    runtime: process.version,
    high,
    ultra,
    extreme,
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
  if (peak >= 4000) process.exitCode = 1;
});
