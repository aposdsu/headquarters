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
  {
    // An error printed whole can hold what a failed query was given.
    files: ["app/**", "components/**", "lib/**", "server/**", "*.ts"],
    // The test runner's own settings never run in the app.
    ignores: ["server/log.ts", "playwright*.config.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        {
          name: "console",
          message:
            "Use logError from server/log.ts, which leaves out the values a failed query was given.",
        },
      ],
    },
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
