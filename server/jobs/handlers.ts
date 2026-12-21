import type { Database } from "../db/index.ts";
import type { Handlers } from "./outbox.ts";
import type { QStashClient } from "./qstash.ts";
import work from "./work/index.generated.ts";

// What HQ's background work does. Each feature's work is a file under
// ./work/, so adding some edits no shared line; how is in
// .claude/skills/side-effects/SKILL.md.

export type DailyTask = (ctx: {
  db: Database;
  qstash: QStashClient | null;
}) => Promise<void>;

/** A file under ./work/: its default export. */
export type Work = {
  /** What carries out each kind of outbox row and scheduled job it adds, by `kind`. */
  handlers?: Handlers;
  /**
   * What it adds to the daily sweep. The sweep runs every file's tasks by
   * order, lower first (ties by file name), so leave gaps between them.
   */
  daily?: readonly { order: number; task: DailyTask }[];
};

/** What carries out each kind of outbox row and scheduled job, by `kind`. */
export const handlers: Handlers = {};
for (const entry of work as readonly Work[]) {
  for (const [kind, handler] of Object.entries(entry.handlers ?? {})) {
    if (kind in handlers) {
      throw new Error(
        `Two files under server/jobs/work handle the job kind "${kind}". Give each kind one handler.`,
      );
    }
    handlers[kind] = handler;
  }
}

/**
 * Work the daily sweep does after handing over jobs and retrying the outbox.
 * Each task must be safe to run twice: QStash repeats a sweep that fails.
 */
export const dailyTasks: DailyTask[] = (work as readonly Work[])
  .flatMap((entry) => entry.daily ?? [])
  .sort((a, b) => a.order - b.order)
  .map(({ task }) => task);
