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
 CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,clerk_id TEXT);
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
 CREATE TABLE IF NOT EXISTS mcp_credentials(id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, digest TEXT NOT NULL UNIQUE, scopes TEXT NOT NULL, createdAt INTEGER NOT NULL, lastUsed INTEGER, expiresAt INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS credential_owner ON mcp_credentials(owner,createdAt);
 CREATE TABLE IF NOT EXISTS mcp_runs(id TEXT PRIMARY KEY, owner TEXT NOT NULL, projectId TEXT NOT NULL, operation TEXT NOT NULL, status TEXT NOT NULL, stage TEXT NOT NULL, versionId TEXT, createdAt INTEGER NOT NULL, requestKey TEXT, fingerprint TEXT, UNIQUE(owner,requestKey), FOREIGN KEY(owner,projectId) REFERENCES projects(owner,id) ON DELETE CASCADE);
 CREATE TABLE IF NOT EXISTS mcp_audit(id INTEGER PRIMARY KEY, stamp INTEGER NOT NULL, owner TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, outcome TEXT NOT NULL);
 CREATE INDEX IF NOT EXISTS audit_time ON mcp_audit(stamp);
 CREATE TABLE IF NOT EXISTS mcp_links(id TEXT PRIMARY KEY, owner TEXT NOT NULL, projectId TEXT NOT NULL, asset TEXT NOT NULL, format TEXT NOT NULL, expires INTEGER NOT NULL, FOREIGN KEY(owner,projectId) REFERENCES projects(owner,id) ON DELETE CASCADE);
 CREATE INDEX IF NOT EXISTS link_expiry ON mcp_links(expires);
 UPDATE mcp_runs SET status='failed',stage='interrupted' WHERE status='running' AND operation!='export';
 UPDATE jobs SET status='failed' WHERE status IN ('running','queued');
 `);
  // SQLite rewrites the users table on DROP COLUMN without changing owner IDs.
  db.transaction(() => {
    db.exec("DROP TABLE IF EXISTS sessions; DROP TABLE IF EXISTS tokens;");
    const columns = db.prepare("PRAGMA table_info(users)").all() as {
      name: string;
    }[];
    const has = (name: string) =>
      columns.some((column) => column.name === name);
    if (!has("clerk_id")) db.exec("ALTER TABLE users ADD COLUMN clerk_id TEXT");
    if (has("hash")) db.exec("ALTER TABLE users DROP COLUMN hash");
    if (has("verified")) db.exec("ALTER TABLE users DROP COLUMN verified");
    db.exec(
      "CREATE UNIQUE INDEX IF NOT EXISTS users_clerk_id ON users(clerk_id)",
    );
  }).immediate();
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
