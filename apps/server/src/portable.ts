import { createRequire } from "node:module";
import type { Store } from "../../../packages/library/src/database";

// Use the host's built-in SQLite on a different Node module ABI. This avoids
// loading a binary built against a different V8 and leaves existing DBs intact.
export function portable(path: string): Store {
  const { DatabaseSync } = createRequire(import.meta.url)(
    "node:sqlite",
  ) as typeof import("node:sqlite");
  const db = new DatabaseSync(path);
  return {
    prepare: (sql) => db.prepare(sql),
    exec: (sql) => db.exec(sql),
    close: () => db.close(),
    transaction<T>(work: () => T) {
      const run = (begin: string) => {
        db.exec(begin);
        try {
          const result = work();
          db.exec("COMMIT");
          return result;
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      };
      return Object.assign(() => run("BEGIN"), {
        immediate: () => run("BEGIN IMMEDIATE"),
      });
    },
  };
}

// Early Node 22 builds omit FTS5 from node:sqlite. Only the rebuildable
// reference index needs it. Use the release's existing libSQL engine in RAM.
export function catalogStore(db: Store): Store {
  const row = db
    .prepare("SELECT sqlite_compileoption_used('ENABLE_FTS5') enabled")
    .get() as { enabled: number };
  if (row.enabled) return db;
  const Catalog = createRequire(import.meta.url)("libsql") as new (
    file: string,
  ) => Store;
  return new Catalog(":memory:");
}
