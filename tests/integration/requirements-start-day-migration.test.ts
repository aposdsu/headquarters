import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { terms } from "../../server/db/schema.ts";
import { createTestDb } from "../support/db.ts";

const folder = path.join(import.meta.dirname, "../../drizzle");

it("gives terms that had begun their first day, and leaves the day of one ahead for officers to choose", async () => {
  const file = readdirSync(folder).find((f) =>
    f.endsWith("_requirements_start_day.sql"),
  )!;
  const statements = readFileSync(path.join(folder, file), "utf8")
    .split("--> statement-breakpoint")
    .map((s) => s.trim());
  const t = await createTestDb();
  try {
    await t.db.insert(terms).values([
      { name: "Begun", startsOn: "2020-01-20", endsOn: "2020-05-15" },
      { name: "Ahead", startsOn: "2999-01-01", endsOn: "2999-05-15" },
    ]);
    await t.client.exec("alter table terms drop column requirements_start_on");
    for (const statement of statements) {
      await t.client.exec(statement);
    }
    const days = await t.db
      .select({ name: terms.name, day: terms.requirementsStartOn })
      .from(terms)
      .orderBy(terms.startsOn);
    expect(days).toEqual([
      { name: "Begun", day: "2020-01-20" },
      { name: "Ahead", day: null },
    ]);
  } finally {
    await t.close();
  }
});
