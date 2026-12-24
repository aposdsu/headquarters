import { eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { chapterSettings, messageReports } from "../db/schema.ts";
import type { Step } from "../jobs/outbox.ts";
import { serviceNow } from "./jobs.ts";
import { callMessages } from "./service.ts";
import { FILES_USED } from "./space.ts";

// The messages service keeps its own photos and files, in the same storage as
// HQ's. Once a day HQ asks how much room they take and tidies up after reports.

const STRAYS = "messages:stray-reports";
const ids = z.array(z.uuid());

const save = (db: Database, name: string, value: string) =>
  db
    .insert(chapterSettings)
    .values({ name, value })
    .onConflictDoUpdate({ target: chapterSettings.name, set: { value } });

async function readStrays(db: Database): Promise<string[]> {
  const [row] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, STRAYS));
  try {
    return ids.safeParse(JSON.parse(row?.value ?? "[]")).data ?? [];
  } catch {
    return [];
  }
}

/**
 * The copies are made before the report is saved, so a report that never was
 * leaves some. One HQ doesn't know two days running isn't still on its way.
 */
async function deleteStrays(db: Database): Promise<void> {
  const service = serviceNow();
  const { reportIds } = await callMessages(service, "reports", { body: null });
  const known = new Set(
    reportIds.length === 0
      ? []
      : (
          await db
            .select({ id: messageReports.id })
            .from(messageReports)
            .where(inArray(messageReports.id, reportIds))
        ).map((report) => report.id),
  );
  const strays = reportIds.filter((id) => !known.has(id));
  const before = await readStrays(db);
  const old = strays.filter((id) => before.includes(id));
  for (const about of old)
    await callMessages(service, "delete-report", { about, body: null });
  const left = strays.filter((id) => !old.includes(id));
  if (left.length > 0) await save(db, STRAYS, JSON.stringify(left));
  else if (before.length > 0)
    await db.delete(chapterSettings).where(eq(chapterSettings.name, STRAYS));
}

export async function checkFiles(db: Database, step: Step): Promise<void> {
  await step("files-total", async () => {
    const { bytes } = await callMessages(serviceNow(), "files-total", {
      body: null,
    });
    await save(db, FILES_USED, String(bytes));
  });
  await step("stray-reports", () => deleteStrays(db));
}
