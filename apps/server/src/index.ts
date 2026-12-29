import { config } from "./config";
import { createServer } from "./server";
try {
  const c = config();
  const app = await createServer(c);
  for (const signal of ["SIGTERM", "SIGINT"])
    process.once(signal, () => void app.close());
  await app.listen({ host: "localhost", port: c.PORT });
} catch (e) {
  const reason = (e as Error).message;
  console.error(
    JSON.stringify({
      level: "error",
      message: /^(Missing or invalid|Incomplete SMTP|WEB_ORIGIN)/.test(reason)
        ? reason
        : "Startup failed. Check storage, runtime assets and port.",
    }),
  );
  process.exit(1);
}
