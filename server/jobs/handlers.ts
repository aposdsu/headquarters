import { checkBackupAge } from "../backups.ts";
import type { Database } from "../db/index.ts";
import { createErrorClient } from "../errors.ts";
import type { Handlers } from "./outbox.ts";
import type { QStashClient } from "./qstash.ts";

// What HQ's background work does. Later tickets add to these two lists; how
// is in .claude/skills/side-effects/SKILL.md.

/** What carries out each kind of outbox row and scheduled job, by `kind`. */
export const handlers: Handlers = {};

export type DailyTask = (ctx: {
  db: Database;
  qstash: QStashClient | null;
}) => Promise<void>;

/**
 * Work the daily sweep does after handing over jobs and retrying the outbox.
 * Each task must be safe to run twice: QStash repeats a sweep that fails.
 */
export const dailyTasks: DailyTask[] = [
  checkBackupAge(createErrorClient(process.env)),
];
