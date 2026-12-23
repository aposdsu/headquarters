import { defineConfig, globalIgnores } from "eslint/config";
import nextTs from "eslint-config-next/typescript";

// ESLint and these rules are the app's own, found in the folder above.
export default defineConfig([
  ...nextTs,
  globalIgnores([".wrangler/**", "worker-configuration.d.ts"]),
]);
