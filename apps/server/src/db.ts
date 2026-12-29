import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import {
  nativeStore,
  type Store,
} from "../../../packages/library/src/database";
import { portable } from "./portable";
declare const FORGEN_BUILD_ABI: string;
export type DB = Store;
export function openDb(path: string) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const differentRuntime =
    typeof FORGEN_BUILD_ABI !== "undefined" &&
    FORGEN_BUILD_ABI !== process.versions.modules;
  const db: Store = differentRuntime
    ? portable(path)
    : nativeStore(new Database(path));
  db.exec(
    "PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;",
  );
  db.exec(`
 CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,hash TEXT NOT NULL,verified INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,owner TEXT REFERENCES users(id) ON DELETE CASCADE,expires INTEGER NOT NULL);
 CREATE TABLE IF NOT EXISTS tokens(hash TEXT PRIMARY KEY,owner TEXT REFERENCES users(id) ON DELETE CASCADE,kind TEXT,expires INTEGER,UNIQUE(owner,kind));
 CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id),name TEXT NOT NULL,head TEXT,createdAt INTEGER NOT NULL,UNIQUE(owner,id));
 CREATE TABLE IF NOT EXISTS versions(id TEXT PRIMARY KEY,owner TEXT,projectId TEXT,parentId TEXT,origin TEXT,label TEXT,createdAt INTEGER,script TEXT,metadata TEXT,stats TEXT,glb TEXT,preview TEXT,
 FOREIGN KEY(owner,projectId) REFERENCES projects(owner,id) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS version_history ON versions(owner,projectId,createdAt);
 CREATE TABLE IF NOT EXISTS candidates(id TEXT PRIMARY KEY,owner TEXT,projectId TEXT,versionId TEXT,prompt TEXT,script TEXT,stats TEXT,FOREIGN KEY(owner,projectId) REFERENCES projects(owner,id) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS proposals(id TEXT PRIMARY KEY,owner TEXT,projectId TEXT,parentId TEXT,data TEXT,expires INTEGER,FOREIGN KEY(owner,projectId) REFERENCES projects(owner,id) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,owner TEXT,projectId TEXT,status TEXT,format TEXT,expires INTEGER,FOREIGN KEY(owner,projectId) REFERENCES projects(owner,id) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY,owner TEXT,stamp INTEGER,input INTEGER,output INTEGER,cost INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS call_time ON calls(stamp,owner);
 CREATE TABLE IF NOT EXISTS limits(bucket TEXT,stamp INTEGER);
 CREATE INDEX IF NOT EXISTS limit_bucket ON limits(bucket,stamp);
 UPDATE jobs SET status='failed' WHERE status IN ('running','queued');
 `);
  // Leave the nanodollar column readable by earlier releases. Preserve provider
  // precision separately and distinguish receipts from estimates on upgrade.
  if (
    !db
      .prepare(
        "SELECT 1 FROM pragma_table_info('calls') WHERE name='billed_pico'",
      )
      .get()
  ) {
    db.exec("ALTER TABLE calls ADD COLUMN billed_pico INTEGER");
  }
  return db;
}
