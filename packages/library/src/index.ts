import { levels, type Detail } from "../../shared/src/detail";
import type Database from "better-sqlite3";
import { nativeStore, type Store } from "./database";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { entry, category, type Entry } from "../../shared/src/index";
import {
  evalScript,
  parseParameters,
  renderPng,
  summarize,
  tx,
  type Session,
} from "../../engine/src/index";
import { source, unit } from "../../shared/src/index";
type Category = Entry["category"];
const keywords: Record<Category, string> = {
  "gear-mechanism": "gear pinion gearbox involute crank transmission sprocket",
  enclosure: "enclosure case housing pcb electronics controller junction",
  landscape:
    "terrain landscape mountain lake ridge island cliff dune beach forest valley shore hills",
  vehicle:
    "car vehicle truck corvette stingray c8 sports coupe pickup boat bus drone ship plane wheelbase",
  interior: "interior room kitchen gallery loft bedroom apartment",
  architecture:
    "architecture building house bridge pavilion lighthouse cabin roof temple",
  furniture:
    "furniture chair seat bench table shelf cabinet bookcase desk sofa",
  nature: "pine birch tree bush flowers grass plant foliage",
  character: "creature humanoid character fox dragon bear explorer",
  assembly: "assembly hinge press actuator caster joint piston",
  mechanical:
    "mechanical flange rotor bearing mount bolt shaft bracket plate nut pulley pipe motor spacer bushing screw heatsink",
  prop: "prop lantern chess rook trunk buoy telescope",
  product: "product desk lamp light speaker clock camera bottle flask coffee",
};
const words = (s: string) =>
  s
    .toLowerCase()
    .match(/[a-z0-9]+/g)
    ?.slice(0, 32)
    .map((w) => w.replace(/s$/, "")) ?? [];
export function detectCategory(query: string) {
  const tokens = new Set(words(query));
  return category.options
    .map((c) => ({
      c,
      n: words(keywords[c]).filter((w) => tokens.has(w)).length,
    }))
    .sort((a, b) => b.n - a.n)
    .find((x) => x.n)?.c;
}
export class Library {
  readonly entries = new Map<string, Entry>();
  private db: Store;
  constructor(connection: Store | Database.Database, dir: string) {
    const db = (this.db =
      "pragma" in connection ? nativeStore(connection) : connection);
    const list = entry
      .array()
      .min(1)
      .parse(JSON.parse(readFileSync(join(dir, "index.json"), "utf8")));
    db.exec(
      "CREATE VIRTUAL TABLE IF NOT EXISTS refs USING fts5(id UNINDEXED,title,prompt,tags,category,notes,tokenize='porter unicode61')",
    );
    db.transaction(() => {
      db.exec("DELETE FROM refs");
      const put = db.prepare("INSERT INTO refs VALUES(?,?,?,?,?,?)");
      for (const e of list) {
        if (
          e.preview !== "previews/" + e.id + ".png" ||
          (!e.stats.watertight && !(e.stats.tris > 0 && /\b(?:quadruped_dog|quadruped_horse|humanoid_base|mannequin|bird|rock|boulder_cluster|cliff_face|vehicle|canyon_flight|hd_vehicle|hd_animal|hd_character)\s*\(|load\(\s*"forgen_/.test(e.script))) ||
          this.entries.has(e.id)
        )
          throw Error("Invalid reference index");
        this.entries.set(e.id, e);
        put.run(e.id, e.title, e.prompt, e.tags.join(" "), e.category, e.notes);
      }
    })();
  }
  retrieve(
    query: string,
    filter?: Category,
    k = 5,
    detail: Detail = "standard",
  ) {
    const tokens = words(query).filter((w) => w.length > 1);
    const preferred = filter ?? detectCategory(query);
    const where = filter ? " AND category=?" : "";
    const rows = tokens.length
      ? (this.db
          .prepare(
            "SELECT id,bm25(refs,0,8,3,6,2,1) AS rank FROM refs WHERE refs MATCH ?" +
              where +
              " ORDER BY rank LIMIT 100",
          )
          .all(
            tokens.map((w) => '"' + w + '"*').join(" OR "),
            ...(filter ? [filter] : []),
          ) as { id: string; rank: number }[])
      : [];
    const scores = new Map(rows.map((r) => [r.id, -r.rank]));
    return [...this.entries.values()]
      .filter((e) => !filter || e.category === filter)
      .map((e) => ({
        e,
        score:
          (levels.indexOf(detail) >= 2 &&
          levels.indexOf(e.detail) >= 2 &&
          (scores.has(e.id) || e.category === preferred)
            ? 8
            : 0) +
          (scores.get(e.id) ?? 0) +
          (preferred === e.category ? 5 : 0),
      }))
      .sort((a, b) => b.score - a.score || a.e.id.localeCompare(b.e.id))
      .slice(0, Math.max(0, Math.min(100, k)))
      .map((x) => x.e);
  }
}
export async function verifyEntry(s: Session, data: unknown) {
  const item = source.parse(data);
  await tx(s, "reset");
  const result = await evalScript(s, item.script, undefined, item.detail);
  const stats = summarize(result);
  const png = await renderPng(s, { view: "iso", size: 640, transparent: true });
  const verified = entry.parse({
    ...item,
    stats,
    units: unit.parse(result.text.match(/unit=(\w+)/)?.[1] ?? "m"),
    parameters: parseParameters(item.script),
    preview: "previews/" + item.id + ".png",
  });
  return { verified, png };
}
