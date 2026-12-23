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
  {
    // The shared buttons name a size at each width, so a size set beside one
    // loses to theirs at every width it doesn't name itself.
    files: ["app/**/*.tsx", "components/**/*.tsx"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...[
          'JSXOpeningElement:has(JSXAttribute[name.name="size"] Literal[value="icon"]) JSXAttribute[name.name="className"]',
          'CallExpression[callee.name="buttonClass"][arguments.1.value="icon"]',
        ].map((button) => ({
          selector: `${button} Literal[value=/(^|\\s)(size|w|h)-/]:not([value=/\\smd:(size|w|h)-.*\\slg:(size|w|h)-/])`,
          message:
            "The shared icon button's md: and lg: sizes win over this one. Name all three, such as size-8 md:size-8 lg:size-8.",
        })),
        {
          selector:
            "Literal[value=/(^|\\s)max-lg:(size|w|h)-/]:not([value=/(^|\\s)md:(max-lg:)?(size|w|h)-/])",
          message:
            "A shared button's md: size wins over max-lg: on a tablet. Name it there too, such as max-lg:h-11 md:max-lg:h-11.",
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
