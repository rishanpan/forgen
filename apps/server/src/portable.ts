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
