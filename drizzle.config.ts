import { defineConfig } from "drizzle-kit";

// `pnpm db:generate` writes a SQL migration in drizzle/ from server/db/schema.ts.
// Migrations are committed and applied by `pnpm db:migrate` (scripts/migrate.ts).
export default defineConfig({
  dialect: "postgresql",
  schema: "./server/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? "",
  },
});
