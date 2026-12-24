/** What a run of the load test found. */
export type Result = {
  /** How many times each expected delivery arrived, by message and connection. */
  deliveries: {
    expected: number;
    lost: number;
    doubled: number;
    unexpected: number;
  };
  /** Milliseconds from sending to arriving, one for each delivery. */
  waits: readonly number[];
  /** Messages the service saved, and reads it accepted. */
  messages: number;
  reads: number;
  /** Rows the database says it wrote, and how often the alarm was set and ran. */
  rowsWritten: number;
  alarms: number;
  alarmRuns: number;
  lists: { asked: number; answered: number };
  searches: { asked: number; answered: number };
  /** Anything that went wrong, in words with no secret in them. */
  problems: readonly string[];
};

/** A refused message was never saved, so nobody was owed it. */
export function takeBack(
  sent: Map<string, { to: ReadonlySet<string> }>,
  deliveries: Result["deliveries"],
  messageId: string,
): void {
  deliveries.expected -= sent.get(messageId)?.to.size ?? 0;
  sent.delete(messageId);
}

export type Check = { name: string; passed: boolean; found: string };

const SLOWEST = 300;

/** The wait that this share of them is no longer than. */
export function percentile(waits: readonly number[], share: number): number {
  const sorted = [...waits].sort((a, b) => a - b);
  return sorted[Math.max(Math.ceil(sorted.length * share) - 1, 0)] ?? NaN;
}

/** Whether one object carried the chapter. */
export function judge(result: Result): { passed: boolean; checks: Check[] } {
  const { deliveries, waits, lists, searches, problems } = result;
  const p95 = percentile(waits, 0.95);
  const wrote = result.rowsWritten + result.alarms;
  // A message is its row and its id's index entry, and how far someone has read
  // is one. Each check for lost connections notes the next, clears itself and
  // sets the alarm.
  const planned = 2 * result.messages + result.reads + 3 * result.alarmRuns;
  const checks: Check[] = [
    {
      name: "Every message arrived once",
      passed:
        deliveries.expected > 0 &&
        waits.length > 0 &&
        deliveries.lost + deliveries.doubled + deliveries.unexpected === 0,
      found: `${deliveries.expected} deliveries, ${deliveries.lost} lost, ${deliveries.doubled} doubled, ${deliveries.unexpected} to the wrong person`,
    },
    {
      name: `95% arrived within ${SLOWEST} ms`,
      passed: p95 <= SLOWEST,
      found: `${Math.round(p95)} ms`,
    },
    {
      name: "The rows written are within a fifth of the plan",
      passed: Math.abs(wrote - planned) * 5 <= planned,
      found: `${wrote} written, ${planned} planned`,
    },
    {
      name: "Every list and search was answered",
      passed:
        lists.answered === lists.asked && searches.answered === searches.asked,
      found: `${lists.answered} of ${lists.asked} lists, ${searches.answered} of ${searches.asked} searches`,
    },
    {
      name: "Nothing went wrong",
      passed: problems.length === 0,
      found: problems.length === 0 ? "no errors" : problems.join("; "),
    },
  ];
  return { passed: checks.every((check) => check.passed), checks };
}
