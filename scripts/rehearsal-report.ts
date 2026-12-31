// What a rehearsed meeting comes to: who got in, what was slowest, what went
// wrong, and how much of each limit it used. Only sums and words, from what
// scripts/rehearse-meeting.ts wrote down.

/** One request a phone made. */
export type Call = {
  /** When it was sent, in milliseconds. */
  at: number;
  /** How long until its answer was whole. */
  ms: number;
  /** What it was for, in words: the same for every phone. */
  name: string;
  /** A page or part of one, or something that saves. */
  kind: "page" | "save";
  /** HTTP status; 0 when no answer came. */
  status: number;
  bytes: number;
  /** Part of the script: a mistyped password, an answer lost on purpose. */
  meant?: true;
};

export type Limit = {
  what: string;
  used: number;
  limit: number;
  per: string;
  /** What happens to what doesn't fit. */
  past: string;
};

export type Rehearsal = {
  people: number;
  signedIn: number;
  signInSeconds: number;
  checkedIn: number;
  checkInSeconds: number;
  /** Members on the list more than once, or with the wrong credit. */
  twice: number;
  rightCredit: number;
  acted: {
    mistyped: number;
    late: number;
    twice: number;
    weak: number;
    /** Of the weak ones, how many really never saw HQ's first answer. */
    lost: number;
  };
  calls: Call[];
  limits: Limit[];
  notes: string[];
};

const MINUTE = 60_000;

/** The most of these in any stretch of one minute. */
export function busiestMinute(times: number[]): number {
  const sorted = [...times].sort((a, b) => a - b);
  let most = 0;
  let from = 0;
  sorted.forEach((at, i) => {
    while (at - sorted[from]! >= MINUTE) from++;
    most = Math.max(most, i - from + 1);
  });
  return most;
}

/** The value that this share of them are at or under. */
export function quantile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? 0;
}

/** Each thing phones asked for, the slowest first. */
export function byName(calls: Call[], kind: Call["kind"]) {
  const groups = Map.groupBy(
    calls.filter((c) => c.kind === kind && !c.meant),
    (c) => c.name,
  );
  return [...groups]
    .map(([name, list]) => {
      const times = list.map((c) => c.ms);
      return {
        name,
        count: list.length,
        middle: quantile(times, 0.5),
        most: quantile(times, 0.95),
        slowest: Math.max(...times),
      };
    })
    .sort((a, b) => b.slowest - a.slowest);
}

/** What went wrong that wasn't part of the script, with how often. */
export function problems(calls: Call[]): { what: string; count: number }[] {
  const wrong = calls.filter(
    (c) => !c.meant && (c.status === 0 || c.status >= 400),
  );
  return [
    ...Map.groupBy(
      wrong,
      (c) =>
        `${c.name}: ${c.status === 0 ? "no answer" : c.status === 429 ? "429, refused by a limit" : c.status}`,
    ),
  ]
    .map(([what, list]) => ({ what, count: list.length }))
    .sort((a, b) => b.count - a.count);
}

/** Everyone in once with the right credit, and nothing refused or failed. */
export const wentWell = (r: Rehearsal) =>
  r.signedIn === r.people &&
  r.checkedIn === r.people &&
  r.twice === 0 &&
  r.rightCredit === r.people &&
  problems(r.calls).length === 0 &&
  r.limits.every((l) => l.used <= l.limit);

const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 9_950 ? 1 : 0)} s`;
const number = (n: number) => n.toLocaleString("en-US");
/** Never "0%" for something that was used. */
const share = ({ used, limit }: Limit) => {
  const percent = (100 * used) / limit;
  return used === 0
    ? "0%"
    : percent < 0.1
      ? "under 0.1%"
      : `${percent < 10 ? percent.toFixed(1) : Math.round(percent)}%`;
};

const table = (head: string[], rows: string[][]) =>
  [head, head.map(() => "---"), ...rows]
    .map((row) => `| ${row.join(" | ")} |`)
    .join("\n");

/** The whole report, in Markdown. */
export function report(r: Rehearsal): string {
  const { mistyped, late, twice, weak, lost } = r.acted;
  const timings = (kind: Call["kind"]) =>
    table(
      ["What", "Times", "Half within", "95% within", "Slowest"],
      byName(r.calls, kind)
        .slice(0, 8)
        .map((g) => [
          g.name,
          number(g.count),
          seconds(g.middle),
          seconds(g.most),
          seconds(g.slowest),
        ]),
    );
  const wrong = problems(r.calls);
  return [
    `## Rehearsal: ${r.people} people on one network`,
    `**${wentWell(r) ? "Everyone got in." : "Something went wrong."}**`,
    [
      `- Signed in: ${r.signedIn} of ${r.people}, in ${Math.round(r.signInSeconds)} seconds. ${mistyped} mistyped their password first.`,
      `- Checked in: ${r.checkedIn} of ${r.people}, in ${Math.round(r.checkInSeconds)} seconds. ${late} scanned a code that had run out, ${twice} sent it twice, and ${weak} had a weak connection: ${lost} of them lost the app's first answer and tried again.`,
      `- On the list more than once: ${r.twice}.`,
      `- Right credit once the event was closed: ${r.rightCredit} of ${r.people}.`,
    ].join("\n"),
    `### Pages\n\n${timings("page")}`,
    `### Saves\n\n${timings("save")}`,
    `### Errors\n\n${
      wrong.length
        ? wrong.map((w) => `- ${number(w.count)} × ${w.what}`).join("\n")
        : "None."
    }`,
    `### Limits\n\n${table(
      ["Limit", "Used", "Of", "Share", "Over it", "What happens past it"],
      r.limits.map((l) => [
        l.what,
        number(l.used),
        `${number(l.limit)} ${l.per}`,
        share(l),
        number(Math.max(0, l.used - l.limit)),
        l.past,
      ]),
    )}`,
    r.notes.length ? r.notes.map((note) => `- ${note}`).join("\n") : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
