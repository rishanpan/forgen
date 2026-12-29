import { z } from "zod";
import { join, resolve } from "node:path";
const amount = z.coerce.number().min(0).max(1000000);
const count = z.coerce.number().int().positive().max(100000);
const schema = z.object({
  NODE_ENV: z
    .enum(["test", "development", "production"])
    .default("development"),
  PORT: count.max(65535).default(8787),
  DATA_DIR: z.string().default("/srv/forgen"),
  DATABASE_PATH: z.string().optional(),
  SESSION_SECRET: z.string().trim().min(32),
  OPENROUTER_API_KEY: z.string().trim().min(1),
  WEB_ORIGIN: z
    .url()
    .refine((x) => /^https?:/.test(x) && new URL(x).origin === x),
  LLM_MODEL: z.string().default("deepseek/deepseek-v4.1-flash-1214"),
  INPUT_USD_PER_M: amount.default(0.075),
  OUTPUT_USD_PER_M: amount.default(0.3),
  DAILY_USD: amount.default(0.25),
  MONTHLY_USD: amount.default(3),
  GLOBAL_DAILY_USD: amount.default(1),
  REQUESTS_PER_MINUTE: count.default(120),
  GENERATIONS_PER_HOUR: count.default(12),
  USER_CONCURRENCY: count.max(8).default(2),
  LOGIN_ATTEMPTS: count.default(8),
  SESSION_POOL: count.max(8).default(8),
  EVAL_TIMEOUT_MS: count.default(15000),
  EXPORT_HOURS: count.default(24),
  MAX_OUTPUT_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .max(67108864)
    .default(33554432),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: count.max(65535).default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.email().optional(),
  COOKIE_SAME_SITE: z.enum(["strict", "lax", "none"]).default("none"),
});
export function config(env: Record<string, string | undefined> = process.env) {
  const result = schema.safeParse(
    Object.fromEntries(
      Object.entries(env).filter(([, v]) => v !== "" && v !== undefined),
    ),
  );
  if (!result.success)
    throw Error(
      "Missing or invalid environment variables: " +
        result.error.issues.map((i) => i.path.join(".")).join(", "),
    );
  const c = result.data;
  if (c.NODE_ENV === "production" && !c.WEB_ORIGIN.startsWith("https://"))
    throw Error("WEB_ORIGIN must use HTTPS in production");
  if (
    !!c.SMTP_HOST !== !!c.SMTP_FROM ||
    !!c.SMTP_USER !== !!c.SMTP_PASS ||
    (!c.SMTP_HOST && c.SMTP_USER)
  )
    throw Error("Incomplete SMTP configuration");
  return {
    ...c,
    DATA_DIR: resolve(c.DATA_DIR),
    DATABASE_PATH: resolve(c.DATABASE_PATH ?? join(c.DATA_DIR, "forgen.db")),
  };
}
export type Config = ReturnType<typeof config>;
export class Problem extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function missing(): never {
  throw new Problem(404, "Resource not found");
}
