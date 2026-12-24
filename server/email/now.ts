import { getDb } from "../db/index.ts";
import { recentSendingState, sendingState, type EmailState } from "./state.ts";

/**
 * Whether HQ can send email now, for what an officer is told after sending
 * some. When it can't be read, nothing is said about it.
 */
export function emailNow(): Promise<EmailState> {
  const read = () => sendingState(getDb());
  // The browser tests change it from one moment to the next.
  const isTest = process.env.APP_TEST_PAGES === "1";
  return (isTest ? read() : recentSendingState(read)).catch(() => "works");
}
