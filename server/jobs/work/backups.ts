import { backupOverdueHandlers, checkBackupAge } from "../../backups.ts";
import { createErrorClient } from "../../errors.ts";
import type { Work } from "../handlers.ts";

export default {
  // The email when the nightly backup is overdue.
  handlers: backupOverdueHandlers(),
  daily: [
    // A missing or overdue nightly backup.
    { order: 40, task: checkBackupAge(createErrorClient(process.env)) },
  ],
} satisfies Work;
