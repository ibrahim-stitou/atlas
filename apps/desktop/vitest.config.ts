import { defineConfig } from "vitest/config";

// Tests de logique pure : pas de DOM, pas de plugin Solid.
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
