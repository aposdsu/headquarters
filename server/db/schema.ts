import { sql } from "drizzle-orm";
import {
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { now } from "../clock.ts";

// Each ticket adds its own tables here, then runs `pnpm db:generate` to write
// the migration. Changes are expand-then-contract: the code already deployed
// must keep working against the new schema.

// Times come from server/clock.ts, so a test that pins the clock sees them;
// the database default only covers rows written outside the app.

export const members = pgTable(
  "members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    // Officers can add a member who has no email yet (#50).
    email: text("email"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$defaultFn(now),
  },
  // One member per email, whatever its letter case.
  (t) => [uniqueIndex("members_email_unique").on(sql`lower(${t.email})`)],
);
