// Tests de bout en bout dans le vrai Atlas (voir e2e/app.ts). Windows seulement.
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { screenshot: "only-on-failure", trace: "retain-on-failure" },
});
