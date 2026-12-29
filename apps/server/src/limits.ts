import { randomUUID } from "node:crypto";
import type { DB } from "./db";
import { Problem, type Config } from "./config";
import type { Usage } from "../../../packages/shared/src/index";
export function rate(db: DB, key: string, limit: number, windowMs = 60000) {
  const now = Date.now();
  const row = db
    .prepare("SELECT COUNT(*) n FROM limits WHERE bucket=? AND stamp>?")
    .get(key, now - windowMs) as { n: number };
  if (row.n >= limit)
    throw new Problem(429, "Rate limit reached. Try again later.");
  db.prepare("INSERT INTO limits VALUES(?,?)").run(key, now);
}
export class Slots {
  private active = new Map<string, number>();
  private total = 0;
  constructor(
    private cap: number,
    private global = 4,
  ) {}
  acquire(user: string) {
    const n = this.active.get(user) ?? 0;
    if (n >= this.cap || this.total >= this.global)
      throw new Problem(429, "Too many active jobs. Wait for a job to finish.");
    this.active.set(user, n + 1);
    this.total++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.total--;
      const left = this.active.get(user)! - 1;
      if (left) this.active.set(user, left);
      else this.active.delete(user);
    };
  }
  async use<T>(user: string, work: () => Promise<T>) {
    const release = this.acquire(user);
    try {
      return await work();
    } finally {
      release();
    }
  }
}
const scale = 1e12;
const units = "coalesce(billed_pico, cost * 1000)";
const receipt = (usd: number) => {
  const pico = Math.round(usd * scale);
  if (!Number.isSafeInteger(pico) || usd < 0) throw Error("Invalid usage cost");
  return pico;
};
// Reservation only. Final charges come from the provider.

export function cost(c: Config, input: number, output: number) {
  return Math.ceil(
    (input * c.INPUT_USD_PER_M + output * c.OUTPUT_USD_PER_M) * 1000,
  );
}
export class Meter {
  constructor(
    private db: DB,
    private c: Config,
  ) {}
  private totals(owner: string) {
    const now = new Date(),
      month = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
      day = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const row = this.db
      .prepare(
        `SELECT ifnull(sum(${units}),0) monthly,ifnull(sum(CASE WHEN stamp>=? THEN ${units} END),0) daily,
 ifnull(sum(billed_pico),0) billed,
  ifnull(sum(CASE WHEN billed_pico IS NULL THEN cost * 1000 ELSE 0 END),0) estimated,
  ifnull(sum(CASE WHEN billed_pico IS NULL THEN 1 ELSE 0 END),0) unpriced,
  ifnull(sum(input),0) promptTokens,ifnull(sum(output),0) completionTokens FROM calls WHERE owner=? AND stamp>=?`,
      )
      .get(day, owner, month) as {
      monthly: number;
      billed: number;
      estimated: number;
      unpriced: number;
      daily: number;
      promptTokens: number;
      completionTokens: number;
    };
    const global = this.db
      .prepare(`SELECT ifnull(sum(${units}),0) n FROM calls WHERE stamp>=?`)
      .get(day) as { n: number };
    return { ...row, global: global.n };
  }
  usage(owner: string): Usage {
    const {
      monthly,
      daily,
      promptTokens,
      completionTokens,
      billed,
      estimated,
      unpriced,
    } = this.totals(owner);
    return {
      monthly: monthly / scale,
      billed: billed / scale,
      estimated: estimated / scale,
      unpriced,
      daily: daily / scale,
      promptTokens,
      completionTokens,
      dailyRemaining: Math.max(0, this.c.DAILY_USD - daily / scale),
      monthlyRemaining: Math.max(0, this.c.MONTHLY_USD - monthly / scale),
    };
  }
  check(owner: string, extra = 0) {
    const t = this.totals(owner);
    for (const [label, spent, cap] of [
      ["Daily", t.daily, this.c.DAILY_USD],
      ["Monthly", t.monthly, this.c.MONTHLY_USD],
      ["Service daily", t.global, this.c.GLOBAL_DAILY_USD],
    ] as const)
      if (spent >= cap * scale || spent + extra > cap * scale)
        throw new Problem(
          429,
          label + " budget exhausted or insufficient for this call.",
        );
  }
  reserve(owner: string, input: number, output: number) {
    const estimate = cost(this.c, input, output);
    return this.db
      .transaction(() => {
        this.check(owner, estimate * 1000);
        const id = randomUUID();
        this.db
          .prepare(
            "INSERT INTO calls(id,owner,stamp,input,output,cost) VALUES(?,?,?,NULL,NULL,?)",
          )
          .run(id, owner, Date.now(), estimate);
        return id;
      })
      .immediate();
  }
  settle(
    owner: string,
    id: string,
    input: number,
    output: number,
    usd?: number,
  ) {
    if (![input, output].every((n) => Number.isSafeInteger(n) && n >= 0))
      throw Error("Invalid token counts");
    const pico = usd === undefined ? null : receipt(usd);
    const updated = this.db
      .prepare(
        `UPDATE calls SET input=?,output=?,billed_pico=?,cost=coalesce(?,cost)
       WHERE id=? AND owner=? AND input IS NULL`,
      )
      .run(
        input,
        output,
        pico,
        pico === null ? null : Math.ceil(pico / 1000),
        id,
        owner,
      );
    if (!updated.changes) throw Error("Unknown or settled reservation");
  }
}
