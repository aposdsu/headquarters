/** What the object has used since it started. */
export type Usage = {
  /** Another one means the object was restarted, and lost its count. */
  started: string;
  rowsRead: number;
  rowsWritten: number;
  /** Rows read for everyone in a chat that was opened. */
  names: number;
  /** Rows read to count what's unread, and what that would be up to 100. */
  unread: number;
  unreadTo100: number;
  /** Times the alarm was set, which is a row written each, and times it ran. */
  alarms: number;
  alarmRuns: number;
  /** Messages that came in over connections. */
  received: number;
};
export type Failure = { name: string; message: string };
