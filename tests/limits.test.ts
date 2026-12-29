import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { verify } from "argon2";
import { hashPassword, randomToken, digest } from "../apps/server/src/auth";
import { config } from "../apps/server/src/config";
import { openDb } from "../apps/server/src/db";
import { cost, Meter, Slots } from "../apps/server/src/limits";
const env = {
  SESSION_SECRET: randomToken(),
  OPENROUTER_API_KEY: randomToken(),
  WEB_ORIGIN: "https://forgen-studio.netlify.app",
};
it("fails fast without revealing configuration values", () => {
  expect(() => config({})).toThrow("SESSION_SECRET");
  expect(() => config({ ...env, SESSION_SECRET: " ".repeat(64) })).toThrow(
    "SESSION_SECRET",
  );
  expect(() => config({ ...env, SMTP_USER: randomToken() })).toThrow(
    "Incomplete SMTP",
  );
});
it("stores Argon2id hashes and separates token signatures", async () => {
  const value = randomToken(),
    encoded = await hashPassword(value);
  expect(encoded).toMatch(/^\$argon2id\$/);
  expect(await verify(encoded, value)).toBe(true);
  expect(digest(value, "test")).not.toBe(digest(value, "csrf:test"));
});
it("settles reservations once and blocks competing daily, monthly and global calls", () => {
  const db = openDb(":memory:");
  try {
    const c = config({
      ...env,
      INPUT_USD_PER_M: "0.02",
      OUTPUT_USD_PER_M: "0.10",
      DAILY_USD: "0.12",
      GLOBAL_DAILY_USD: "0.13",
    });
    expect(cost(c, 1000000, 1000000)).toBe(120000000);
    const meter = new Meter(db, c);
    const id = meter.reserve("one", 1000000, 1000000);
    expect(() => meter.reserve("one", 1, 1)).toThrow("Daily");
    expect(() => meter.reserve("two", 1000000, 0)).toThrow("Service daily");
    meter.settle("one", id, 1000000, 0, 0.02);
    expect(() => meter.settle("one", id, 0, 0)).toThrow();
    expect(meter.usage("one").monthly).toBe(0.02);
    expect(() =>
      new Meter(db, { ...c, MONTHLY_USD: 0.02 }).check("one"),
    ).toThrow("Monthly");
    expect(meter.usage("two").monthly).toBe(0);
  } finally {
    db.close();
  }
});
it("releases concurrency after a failed task", async () => {
  const slots = new Slots(1);
  await slots.use("u", async () => {
    await expect(slots.use("u", async () => 1)).rejects.toThrow("active jobs");
  });
  await expect(slots.use("u", async () => 2)).resolves.toBe(2);
});
it("uses the provider receipt including zero, and shows unpriced calls separately", () => {
  const db = openDb(":memory:");
  try {
    const c = config(env);
    expect([c.DAILY_USD, c.MONTHLY_USD, c.GLOBAL_DAILY_USD]).toEqual([
      0.25, 3, 1,
    ]);
    const m = new Meter(db, c);
    m.settle("u", m.reserve("u", 10, 10), 200, 20, 0);
    expect(m.usage("u").monthly).toBe(0);
    m.settle("u", m.reserve("u", 1, 1), 20, 50, 0.00043541616);
    m.settle("u", m.reserve("u", 100, 200), 20, 50);
    expect(m.usage("u").billed).toBe(0.00043541616);
    expect(m.usage("u").unpriced).toBe(1);
    expect(m.usage("u").estimated).toBeGreaterThan(0);
    m.settle("u", m.reserve("u", 2, 2), 1, 1, 1);
    expect(() => m.reserve("other", 2, 2)).toThrow("Service daily");
  } finally {
    db.close();
  }
});

it("upgrades a prior ledger exactly once and preserves historical estimates", () => {
  const root = mkdtempSync(join(tmpdir(), "forgen-ledger-"));
  const path = join(root, "forgen.db");
  try {
    const old = new Database(path);
    try {
      old.exec(
        "CREATE TABLE calls(id TEXT PRIMARY KEY,owner TEXT,stamp INTEGER,input INTEGER,output INTEGER,cost INTEGER NOT NULL)",
      );
      old
        .prepare("INSERT INTO calls VALUES(?,?,?,?,?,?)")
        .run("prior", "u", Date.now(), 50, 10, 500000);
    } finally {
      old.close();
    }
    const c = config(env);
    const db = openDb(path);
    try {
      const m = new Meter(db, c);
      expect(m.usage("u")).toMatchObject({
        estimated: 0.0005,
        billed: 0,
        unpriced: 1,
      });
      m.settle("u", m.reserve("u", 10, 10), 10, 10, 0.00043541616);
    } finally {
      db.close();
    }
    const reopened = openDb(path);
    try {
      expect(new Meter(reopened, c).usage("u")).toMatchObject({
        estimated: 0.0005,
        billed: 0.00043541616,
        monthly: 0.00093541616,
        unpriced: 1,
      });
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
