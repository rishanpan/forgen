import type Database from "better-sqlite3";
// The catalog and API use only synchronous statements and non-nested transactions.
type Value = string | number | null;
export interface Store {
  exec(sql: string): void;
  prepare(sql: string): {
    run(...args: Value[]): { changes: number | bigint };
    get(...args: Value[]): unknown;
    all(...args: Value[]): unknown[];
  };
  transaction<T>(work: () => T): { (): T; immediate(): T };
  close(): void;
}

// Narrow the overloaded native statement API to positional bindings.
export function nativeStore(db: Database.Database): Store {
  return {
    prepare: (sql) => db.prepare<Value[]>(sql),
    exec: (sql) => db.exec(sql),
    close: () => db.close(),
    transaction<T>(work: () => T) {
      return db.transaction(work);
    },
  };
}
