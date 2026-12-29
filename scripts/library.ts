import { createSession } from "../packages/engine/src/index";
import { verifyEntry } from "../packages/library/src/index";
import { source, id, entry } from "../packages/shared/src/index";
import Database from "better-sqlite3";
import { join } from "node:path";
import {
  readFile,
  readdir,
  writeFile,
  rename,
  mkdir,
  copyFile,
  cp,
} from "node:fs/promises";
const root = "packages/library",
  dir = join(root, "entries");
const [action, candidate, details] = process.argv.slice(2);
const json = async (path: string) => JSON.parse(await readFile(path, "utf8"));
const serialize = (v: unknown) => JSON.stringify(v, null, 2) + "\n";
const session = await createSession();
try {
  if (action === "promote") {
    const path = process.env.DATABASE_PATH;
    if (!path || !details)
      throw Error(
        "Supply DATABASE_PATH, candidate UUID and editorial JSON file",
      );
    const db = new Database(path, { readonly: true, fileMustExist: true });
    const row = db
      .prepare("SELECT script,prompt FROM candidates WHERE id=?")
      .get(id.parse(candidate)) as
      { script: string; prompt: string } | undefined;
    db.close();
    if (!row) throw Error("Candidate not found");
    const item = source.parse({ ...(await json(details)), ...row });
    await verifyEntry(session, item);
    await writeFile(join(dir, item.id + ".json"), serialize(item), {
      flag: "wx",
    });
  } else if (action !== "verify") throw Error("Expected verify or promote");
  const items = [];
  await mkdir(root + "/previews", { recursive: true });
  for (const file of (await readdir(dir)).sort()) {
    if (!file.endsWith(".json")) continue;
    const data = await json(join(dir, file));
    const src = entry.safeParse(data);
    const { verified, png } = await verifyEntry(
      session,
      src.success
        ? source.parse(
            Object.fromEntries(
              Object.keys(source.shape).map((k) => [k, data[k]]),
            ),
          )
        : data,
    );
    if (file !== verified.id + ".json") throw Error("Entry filename mismatch");
    await writeFile(join(root, verified.preview), png);
    await writeFile(join(dir, file), serialize(verified));
    items.push(verified);
    console.log(verified.id, verified.stats.faces);
  }
  if (items.length < 60) throw Error("Incomplete seed collection");
  await writeFile(root + "/index.tmp", serialize(items));
  await rename(root + "/index.tmp", root + "/index.json");
  await cp(root + "/previews", "dist/library/previews", { recursive: true });
  await copyFile(root + "/index.json", "dist/library/index.json");
  console.log("Strict verification complete", items.length);
} finally {
  session.close();
}
