import { and } from "drizzle-orm";
import { z } from "zod";
import { type Database } from "../../db/index.ts";
import { tasks } from "../../db/schema.ts";
import {
  inTab,
  matchesSearch,
  STATE_WORD,
  WHO_TABS,
} from "../../../lib/whos-done.ts";
import { getChapterSettings } from "../../chapter-settings.ts";
import { chapterToday, formatChapterTime } from "../../chapter-time.ts";
import { toCsv } from "../../csv.ts";
import { can, loadAccess } from "../../permissions/check.ts";
import { getTask, whosDone, type Task } from "../../tasks.ts";
import { defineAction, Forbidden, NotFound } from "../define.ts";
import { allIn } from "../../in-turn.ts";
import { FEATURE, columns } from "./task-fields.ts";

const WHOS_DONE_COLUMNS = [
  "Member",
  "Status",
  "Done on",
  "Member status",
] as const;

export const downloadInput = z.object({
  taskId: z.uuid(),
  filter: z
    .object({
      tab: z.enum(WHO_TABS).default("all"),
      search: z
        .string()
        .max(200, "Use 200 characters or fewer in the search.")
        .optional(),
    })
    .default({ tab: "all" }),
});

/**
 * What Who's done shows for a tab and a search as a CSV file, named after the
 * task, the tab and today, with any more columns a caller adds per member.
 */
export async function whosDoneFile(
  tx: Database,
  task: Task,
  { tab, search }: z.output<typeof downloadInput>["filter"],
  more?: { columns: string[]; cells: (memberId: string) => string[] },
) {
  const [rows, { timeZone }] = await allIn(tx, [
    async () => whosDone(tx, task),
    async () => getChapterSettings(tx),
  ]);
  const slug = task.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return {
    fileName: `${slug || "task"}-${tab}-${chapterToday(timeZone)}.csv`,
    csv: toCsv([
      [...WHOS_DONE_COLUMNS, ...(more?.columns ?? [])],
      ...rows
        .filter(
          (r) => inTab(tab, r.state) && matchesSearch(r.member.name, search),
        )
        .map((r) => [
          r.member.name,
          STATE_WORD[r.state],
          r.doneAt ? formatChapterTime(r.doneAt, timeZone, "yyyy-MM-dd") : "",
          r.status ?? "",
          ...(more?.cells(r.member.id) ?? []),
        ]),
    ]),
  };
}

/**
 * Who's done as a CSV file. Downloading also needs "Create tasks", like the
 * table, and every download is in the audit log (without what the file holds).
 */
export const downloadWhosDone = defineAction({
  name: "tasks.download",
  input: downloadInput,
  permission: "download-csvs",
  feature: FEATURE,
  run: async ({ tx, actor, input }) => {
    if (!can(await loadAccess(tx, actor.memberId), "create-tasks")) {
      throw new Forbidden();
    }
    const task = await getTask(tx, input.taskId);
    // A hand-over has no Who's done; its own page shows who ticked it.
    if (!task || task.how === "transition") throw new NotFound("That task");
    return whosDoneFile(tx, task, input.filter);
  },
  audit: (input, r) => ({
    summary: "Downloaded who's done for a task",
    recordType: "task",
    recordId: input.taskId,
    recordName: r.fileName,
  }),
});
