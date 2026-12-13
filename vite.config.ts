import { defineConfig } from "vitest/config";

export default defineConfig(({ command }) => ({
  base: command === "build" ? "/stock-app/" : "/",
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
}));
