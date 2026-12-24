/** What the object has used since it started. */
export type Usage = {
  /** Another one means the object was restarted, and lost its count. */
  started: string;
  rowsRead: number;
  rowsWritten: number;
  /** Times the alarm was set, which is a row written each, and times it ran. */
  alarms: number;
  alarmRuns: number;
  /** Messages that came in over connections. */
  received: number;
};
export type Failure = { name: string; message: string };
