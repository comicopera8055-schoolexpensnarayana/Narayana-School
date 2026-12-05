import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    environment: "happy-dom",
    include: ["tests/**/*.test.tsx", "tests/**/*.test.ts"],
    reporters: ["default", "junit"],
    outputFile: { junit: "test-results/junit.xml" },
    // Tests write to a shared localStorage; running files one at a time keeps
    // them from interfering through the same happy-dom globals.
    fileParallelism: false,
    // The UI tests drive real date pickers and modals; 5s is tight on a loaded
    // CI box, and a timeout there reads as a product bug.
    testTimeout: 20000,
  },
});
