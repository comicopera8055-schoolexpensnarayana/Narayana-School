import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    environment: "happy-dom",
    include: ["tests/**/*.test.tsx"],
    reporters: ["default", "junit"],
    outputFile: { junit: "test-results/junit.xml" },
  },
});
