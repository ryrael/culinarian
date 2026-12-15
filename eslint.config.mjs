// The rules Obsidian's plugin review uses. Run with `npm run lint` before a release.
import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  // Build output, Node build scripts and the dev tools in tools/ are not plugin code.
  globalIgnores(["node_modules", "main.js", "esbuild.config.mjs", "version-bump.mjs", "tools", "test"]),
  ...obsidianmd.configs.recommended,
  {
    languageOptions: {
      parserOptions: { projectService: { allowDefaultProject: ["eslint.config.*"] } },
    },
  },
]);
