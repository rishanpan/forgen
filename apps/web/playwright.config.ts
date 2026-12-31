import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 420000,
  expect: { timeout: 60000 },
  use: {
    actionTimeout: 60000,
    baseURL: "http://localhost:4173",
    viewport: { width: 1440, height: 900 },
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: {
        browserName: "chromium",
        launchOptions: {
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
          args: [
            "--enable-unsafe-swiftshader",
            "--use-gl=angle",
            "--use-angle=swiftshader",
          ],
        },
      },
    },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  webServer: [
    { command: "node e2e/server.mjs", port: 8787 },
    {
      command: "pnpm exec vite preview --mode e2e --host localhost",
      port: 4173,
    },
  ],
});
