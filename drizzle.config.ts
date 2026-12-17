import { defineConfig } from "drizzle-kit";

// `pnpm db:generate` (scripts/generate-migration.ts) writes a SQL migration in
// drizzle/ from server/db/schema.ts. Run it rather than `drizzle-kit generate`,
// which would diff against the wrong snapshot and edit the journal. Migrations
// are committed and applied by `pnpm db:migrate` (scripts/migrate.ts).
export default defineConfig({
  dialect: "postgresql",
  schema: "./server/db/schema.ts",
  out: "./drizzle",
  dbCredentials: {
    url: process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL ?? "",
  },
});
