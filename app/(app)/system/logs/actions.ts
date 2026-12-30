"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { toCsv } from "@/server/csv";
import { getDb } from "@/server/db";
import { markFixed } from "@/server/logs/errors";
import { readLogs } from "@/server/logs/read";
import { requireSystemPage } from "@/server/system-page-access";
import { LOG_COLUMNS, LOG_TABS, type LogTab } from "@/lib/log-columns";

// The Logs page's Server Actions. Each checks who is asking on the server.

const MOST_IN_A_FILE = 10_000;

const Download = z
  .object({
    tab: z.enum(LOG_TABS.map((t) => t.value) as [LogTab, ...LogTab[]]),
    search: z.string().max(200),
    status: z.string().max(20),
    person: z.string().max(64),
    dates: z.enum(["any", "today", "7d", "30d", "custom"]),
    from: z.string().max(10),
    to: z.string().max(10),
    dir: z.enum(["asc", "desc"]),
  })
  .strict();

/** The open tab's entries matching the search and filters, as a CSV file. */
export async function downloadLogs(input: unknown) {
  await requireSystemPage();
  const parsed = Download.safeParse(input);
  if (!parsed.success) return { ok: false as const, error: "Check this." };
  const query = parsed.data;
  const db = getDb();
  const { timeZone } = await getChapterSettings(db);
  const { rows } = await readLogs(db, query, timeZone, {
    offset: 0,
    limit: MOST_IN_A_FILE,
  });
  const columns = LOG_COLUMNS[query.tab];
  return {
    ok: true as const,
    data: {
      fileName: `logs-${parsed.data.tab}-${chapterToday(timeZone)}.csv`,
      csv: toCsv([
        columns.map((c) => c.label),
        ...rows.map((r) => columns.map((c) => c.text(r))),
      ]),
    },
  };
}

/** Closes an error. It opens again by itself if it comes back. */
export async function markErrorFixed(id: string) {
  await requireSystemPage();
  if (!z.uuid().safeParse(id).success) return;
  await markFixed(getDb(), id);
  revalidatePath("/system/logs");
  revalidatePath("/system");
}
