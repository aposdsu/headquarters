import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Playwright fixtures call their callback `use`, which isn't React's hook.
    files: ["tests/acceptance/**", "tests/support/**"],
    rules: { "react-hooks/rules-of-hooks": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Playwright's output.
    "test-results/**",
    "playwright-report/**",
    // The browsable design file: plain browser scripts, not part of the app.
    "design-file/**",
    // Agent sessions' git worktrees: each is its own checkout, linted there.
    ".claude/**",
    // Packages of their own, linted by their own commands.
    "workers/**",
  ]),
]);

export default eslintConfig;
