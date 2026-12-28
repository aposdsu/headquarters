import { lt } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import {
  emailLog,
  errorLog,
  jobLog,
  systemSignInLog,
} from "../db/schema.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Errors, emails and jobs are kept 90 days; sign-ins 12 months. Changes are kept for good. */
const KEEP_DAYS = 90;
const KEEP_SIGN_INS_DAYS = 365;

/** Deletes the entries past their time. Safe to run twice. */
export async function deleteOldLogs(db: Database): Promise<void> {
  const before = (days: number) => new Date(now().getTime() - days * DAY_MS);
  await db.delete(errorLog).where(lt(errorLog.lastSeenAt, before(KEEP_DAYS)));
  await db.delete(emailLog).where(lt(emailLog.at, before(KEEP_DAYS)));
  await db.delete(jobLog).where(lt(jobLog.at, before(KEEP_DAYS)));
  await db
    .delete(systemSignInLog)
    .where(lt(systemSignInLog.at, before(KEEP_SIGN_INS_DAYS)));
}
