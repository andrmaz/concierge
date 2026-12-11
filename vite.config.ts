import { configDefaults } from "vite-plus/test/config";
import { defineConfig } from "vite-plus";

// Vendored upstream skills; keep them byte-for-byte so updates diff cleanly.
const vendoredSkills = [".agents/skills/langfuse/**", ".agents/skills/mastra/**"];

export default defineConfig({
  fmt: { ignorePatterns: vendoredSkills },
  lint: { ignorePatterns: vendoredSkills },
  test: { exclude: [...configDefaults.exclude, ...vendoredSkills] },
  pack: {
    entry: { cli: "src/cli.ts" },
    platform: "node",
    target: "node24",
    format: "esm",
    dts: false,
  },
});
