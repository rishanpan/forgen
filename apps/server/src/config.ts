import { detail } from "../../../packages/shared/src/index";
import { z } from "zod";
import { join, resolve } from "node:path";
const amount = z.coerce.number().min(0).max(1000000);
const count = z.coerce.number().int().positive().max(100000);
const schema = z.object({
  NODE_ENV: z
    .enum(["test", "development", "production"])
    .default("development"),
  PUBLIC_API_URL: z
    .url()
    .refine((v) => new URL(v).origin === v && /^https?:/.test(v))
    .optional(),
  MCP_PATH: z
    .string()
    .regex(/^\/[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*$/)
    .refine((v) => !/^\/(api|files|healthz|readyz)(\/|$)/.test(v))
    .default("/mcp"),
  MCP_ORIGINS: z
    .string()
    .default("https://chatgpt.com,https://claude.ai")
    .transform((s) =>
      s
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean),
    )
    .pipe(
      z.array(
        z.url().refine((v) => new URL(v).origin === v && /^https?:/.test(v)),
      ),
    ),
  MCP_WIDGET: z.enum(["on", "off"]).default("on"),
  PORT: count.max(65535).default(8787),
  DATA_DIR: z.string().default("/srv/forgen"),
  DATABASE_PATH: z.string().optional(),
  CLERK_ISSUER: z
    .url()
    .refine((x) => x.startsWith("https://") && new URL(x).origin === x),
  CLERK_SECRET_KEY: z.string().trim().min(1).optional(),
  CLERK_JWT_KEY: z
    .string()
    .trim()
    .min(1)
    .transform((x) => x.replaceAll("\\n", "\n"))
    .optional(),
  CLERK_JWKS_URL: z
    .url()
    .refine(
      (x) =>
        x.startsWith("https://") &&
        !new URL(x).username &&
        !new URL(x).password,
    )
    .optional(),
  OPENROUTER_API_KEY: z.string().trim().min(1),
  WEB_ORIGIN: z
    .url()
    .refine((x) => /^https?:/.test(x) && new URL(x).origin === x),
  CRITIQUE_MODEL: z.string().trim().optional(),
  LLM_MODEL: z.string().default("deepseek/deepseek-v4.1-flash-1214"),
  INPUT_USD_PER_M: amount.default(0.075),
  OUTPUT_USD_PER_M: amount.default(0.3),
  DAILY_USD: amount.default(0.25),
  MONTHLY_USD: amount.default(3),
  GLOBAL_DAILY_USD: amount.default(1),
  REQUESTS_PER_MINUTE: count.default(120),
  GENERATIONS_PER_HOUR: count.default(12),
  USER_CONCURRENCY: count.max(8).default(2),
  SESSION_POOL: count.max(8).default(8),
  EVAL_TIMEOUT_MS: count.default(15000),
  EXPORT_HOURS: count.default(24),
  MAX_DETAIL: detail.default("extreme"),
  HEAVY_RSS_MIB: count.max(4500).default(3000),
  MAX_OUTPUT_BYTES: z.coerce
    .number()
    .int()
    .min(1024)
    .max(134217728)
    .default(100663296),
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
    c.NODE_ENV === "production" &&
    [c.PUBLIC_API_URL, ...c.MCP_ORIGINS].some(
      (v) => v && !v.startsWith("https://"),
    )
  )
    throw Error("PUBLIC_API_URL and MCP_ORIGINS must use HTTPS in production");
  if (!c.CLERK_JWT_KEY && !c.CLERK_SECRET_KEY)
    throw Error(
      "Missing or invalid environment variables: CLERK_JWT_KEY or CLERK_SECRET_KEY",
    );
  return {
    ...c,
    PUBLIC_API_URL:
      c.PUBLIC_API_URL ??
      (c.NODE_ENV === "production" ? undefined : "http://localhost:" + c.PORT),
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
