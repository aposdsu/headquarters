import { getDb } from "../db/index.ts";
import { emailState, recentEmailState, type EmailState } from "./state.ts";

/**
 * Whether HQ can send email now, for what an officer is told after sending
 * some. When it can't be read, nothing is said about it.
 */
export const emailNow = (): Promise<EmailState> =>
  recentEmailState(() => emailState(getDb())).catch(() => "works");
