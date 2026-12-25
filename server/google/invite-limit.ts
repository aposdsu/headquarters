import { randomUUID } from "node:crypto";
import { z } from "zod";
import { now } from "../clock.ts";
import { outsideFetch } from "../mocks/outside.ts";

// How many calendar invitations Google takes from the chapter's calendar
// account before it refuses, and whether the permissions it was approved with
// are enough, tried on a calendar made for it and deleted afterwards. It takes
// an access token someone has just approved and keeps nothing. Every guest is
// the one address it's given, with something added after a plus, so only its
// owner is ever emailed. Nothing it prints holds an address, a token or a link.

/** Far under the 10,000 outside invitations Google documents as too many. */
export const MOST_GUESTS = 300;
export const BATCH = 10;
/** The check's one guest and one share, besides the guests asked for. */
export const emailsFor = (guests: number) => guests + 2;
export const TEST_CALENDAR = "HQ invitation test (safe to delete)";

const API = "https://www.googleapis.com/calendar/v3";
const TIMEOUT_MS = 10_000;
/** The waits between tries to delete the calendar. */
const DELETE_WAITS_MS = [1_000, 2_000, 4_000, 8_000];
/** What the longest address made from the given one adds before the @. */
const ADDED_TO_ADDRESS = 14;

export type Refusal = {
  status: number | null;
  reason: string | null;
  /** Google's words, without addresses or links. */
  message: string | null;
  /** The permissions Google names, if it names any. */
  permission: string | null;
};

export type StepName = "make" | "public" | "event" | "share" | "delete";
export type Step = {
  step: StepName;
  result: "worked" | "failed" | "not-tried";
  refusal: Refusal | null;
  seconds: number;
};

export type InvitationReport = {
  steps: Step[];
  guests: number;
  /** Guests in the batches Google took. */
  invited: number;
  batches: number;
  /** Spent sending batches. */
  seconds: number;
  /** The refusal that ended the batches. */
  stopped: Refusal | null;
  /** Someone asked it to stop before all were invited. */
  interrupted: boolean;
  calendarLeft: boolean;
};

export type InvitationDeps = {
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Asked before each batch, so a person can end it and still have it delete. */
  shouldStop?: () => boolean;
};

const ErrorBody = z.object({
  error: z.object({
    message: z.string().optional(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional(),
    details: z.array(z.unknown()).optional(),
  }),
});

const SCOPE = /https:\/\/www\.googleapis\.com\/auth\/([\w.]+)/g;
/** A permission as Google's address for it ends, such as "calendar.acls". */
const shortScope = (scope: string) => scope.replace(SCOPE, "$1");

const withoutPrivate = (text: string) =>
  text
    .replace(/https?:\/\/[^\s"'<>]+/g, "[link]")
    .replace(/[^\s"'<>:,;]+@[^\s"'<>:,;]+/g, "[address]")
    .slice(0, 500);

class Refused extends Error {
  readonly refusal: Refusal;
  constructor(refusal: Refusal) {
    super("Google refused.");
    this.refusal = refusal;
  }
}

async function refusalOf(response: Response): Promise<Refusal> {
  const body = ErrorBody.safeParse(await response.json().catch(() => null)).data
    ?.error;
  const named = [
    ...`${response.headers.get("www-authenticate") ?? ""} ${JSON.stringify(body?.details ?? [])}`.matchAll(
      SCOPE,
    ),
  ].map((match) => match[1]!);
  return {
    status: response.status,
    reason: body?.errors?.[0]?.reason ?? null,
    message: body?.message ? withoutPrivate(body.message) : null,
    permission: [...new Set(named)].join(", ") || null,
  };
}

/** For a call Google never answered, or answered with something else. */
const unanswered = (error: unknown): Refusal =>
  error instanceof Refused
    ? error.refusal
    : {
        status: null,
        reason: null,
        message:
          error instanceof DOMException && error.name === "TimeoutError"
            ? "Google didn't answer in time."
            : "The call to Google didn't finish.",
        permission: null,
      };

export async function runInvitationTest(
  {
    accessToken,
    address,
    guests,
  }: { accessToken: string; address: string; guests: number },
  deps: InvitationDeps = {},
): Promise<InvitationReport> {
  if (!Number.isInteger(guests) || guests < 1 || guests > MOST_GUESTS)
    throw new Error(`Invite from 1 to ${MOST_GUESTS} guests.`);
  const doFetch = deps.fetch ?? outsideFetch;
  const sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const [local, domain] = address.split("@") as [string, string];
  const run = randomUUID().slice(0, 6);
  const guest = (tag: string | number) => `${local}+hq${run}-${tag}@${domain}`;

  /** One try: it stops at the first refusal. */
  async function call(method: string, path: string, body?: object) {
    const response = await doFetch(`${API}/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(body && { "Content-Type": "application/json" }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Refused(await refusalOf(response));
    return response;
  }

  const report: InvitationReport = {
    steps: (["make", "public", "event", "share", "delete"] as const).map(
      (step) => ({ step, result: "not-tried", refusal: null, seconds: 0 }),
    ),
    guests,
    invited: 0,
    batches: 0,
    seconds: 0,
    stopped: null,
    interrupted: false,
    calendarLeft: false,
  };
  const since = (start: Date) =>
    Math.round((now().getTime() - start.getTime()) / 100) / 10;

  async function step(name: StepName, work: () => Promise<unknown>) {
    const found = report.steps.find((one) => one.step === name)!;
    const start = now();
    try {
      await work();
      found.result = "worked";
    } catch (error) {
      found.result = "failed";
      found.refusal = unanswered(error);
    }
    found.seconds = since(start);
    return found;
  }

  const inAnHour = (hours: number) => ({
    dateTime: new Date(now().getTime() + hours * 3_600_000).toISOString(),
  });
  let calendar = "";
  const invite = (to: string[]) =>
    call("POST", `${calendar}/events?sendUpdates=all`, {
      summary: "Test event from HQ (please ignore)",
      start: inAnHour(24),
      end: inAnHour(25),
      attendees: to.map((email) => ({ email })),
      guestsCanInviteOthers: false,
      guestsCanSeeOtherGuests: false,
    });

  /** Tries again while Google is busy, since the calendar mustn't be left. */
  async function remove() {
    for (let attempt = 0; ; attempt++) {
      try {
        await call("DELETE", calendar);
        return;
      } catch (error) {
        const { status, reason } = unanswered(error);
        // Already gone.
        if (status === 410) return;
        const isBusy =
          status === null ||
          status === 429 ||
          status >= 500 ||
          reason === "rateLimitExceeded" ||
          reason === "userRateLimitExceeded";
        if (!isBusy || attempt === DELETE_WAITS_MS.length) throw error;
        await sleep(DELETE_WAITS_MS[attempt]!);
      }
    }
  }

  const made = await step("make", async () => {
    const response = await call("POST", "calendars", {
      summary: TEST_CALENDAR,
    });
    const { id } = z
      .object({ id: z.string().min(1) })
      .parse(await response.json());
    calendar = `calendars/${encodeURIComponent(id)}`;
  });
  // With no answer, or Google's own trouble, it may have been made all the same.
  report.calendarLeft =
    made.refusal !== null &&
    (made.refusal.status === null || made.refusal.status >= 500);
  if (!calendar) return report;

  try {
    const checks: [StepName, () => Promise<unknown>][] = [
      [
        "public",
        () =>
          call("POST", `${calendar}/acl`, {
            role: "reader",
            scope: { type: "default" },
          }),
      ],
      ["event", () => invite([guest("check")])],
      [
        "share",
        () =>
          call("POST", `${calendar}/acl?sendNotifications=true`, {
            role: "reader",
            scope: { type: "user", value: guest("share") },
          }),
      ],
    ];
    for (const [name, work] of checks) {
      if ((await step(name, work)).result !== "worked") return report;
    }

    const start = now();
    while (report.invited < guests) {
      if (deps.shouldStop?.()) {
        report.interrupted = true;
        break;
      }
      const batch = Array.from(
        { length: Math.min(BATCH, guests - report.invited) },
        (_, i) => guest(report.invited + i + 1),
      );
      try {
        await invite(batch);
      } catch (error) {
        report.stopped = unanswered(error);
        break;
      }
      report.invited += batch.length;
      report.batches++;
    }
    report.seconds = since(start);
    return report;
  } finally {
    const deleted = await step("delete", remove);
    report.calendarLeft = deleted.result !== "worked";
  }
}

const STEPS: Record<StepName, string> = {
  make: "Make a calendar",
  public: "Make it public",
  event: "Add an event with a guest",
  share: "Share it with an email address",
  delete: "Delete the calendar",
};
const RESULTS = {
  worked: "worked",
  failed: "FAILED",
  "not-tried": "not tried",
};

const said = ({ status, reason, message, permission }: Refusal) =>
  [
    status,
    reason,
    message,
    permission && `Google names the permission ${permission}`,
  ]
    .filter(Boolean)
    .join(", ");

const domainOf = (email: string) => email.split("@")[1]!.toLowerCase();
const isWithin = (domain: string, other: string) =>
  domain === other || domain.endsWith(`.${other}`);

/** What's wrong with the address the guests would be made from, if anything. */
function wrongAddress(address: string, accountEmail: string): string | null {
  if (!z.email().max(254).safeParse(address).success)
    return "That isn't an email address.";
  if (address.includes("+")) return "Leave out the + and what follows it.";
  if (address.indexOf("@") > 64 - ADDED_TO_ADDRESS)
    return "Use an address with a shorter name before the @.";
  const theirs = domainOf(address);
  const ours = domainOf(accountEmail);
  // Google counts only guests outside, and nobody in the chapter is emailed.
  return isWithin(theirs, ours) || isWithin(ours, theirs)
    ? "Use an address outside the chapter's own domain."
    : null;
}

/**
 * Asks for the address and how many, says how many emails go out, waits for a
 * yes, runs the test and prints what happened. True when every step worked,
 * whether or not Google stopped the invitations.
 */
export async function invitationTestCommand(
  {
    accessToken,
    accountEmail,
    scopes,
    ask,
    print,
  }: {
    accessToken: string;
    /** The calendar account that was approved. */
    accountEmail: string;
    /** The permissions Google granted. */
    scopes: string[];
    ask: (question: string) => Promise<string>;
    print: (line: string) => void;
  },
  deps: InvitationDeps = {},
): Promise<boolean> {
  const address = (
    await ask("Your own email address, outside the chapter's: ")
  ).trim();
  const wrong = wrongAddress(address, accountEmail);
  if (wrong) {
    print(wrong);
    return false;
  }
  const typed = (await ask(`Guests to invite (1 to ${MOST_GUESTS}): `)).trim();
  const guests = Number(typed);
  if (!Number.isInteger(guests) || guests < 1 || guests > MOST_GUESTS) {
    print(`Type a whole number from 1 to ${MOST_GUESTS}.`);
    return false;
  }
  print(
    `This sends ${emailsFor(guests)} emails, all to your address with something added after a +.`,
  );
  print(
    "Google may also email that the events are cancelled when the test calendar is deleted.",
  );
  if ((await ask("Send them? Type yes: ")).trim().toLowerCase() !== "yes") {
    print("Nothing was sent.");
    return false;
  }

  // Ctrl+C stops inviting, so the calendar is still deleted.
  let isStopped = false;
  const stop = () => void (isStopped = true);
  process.on("SIGINT", stop);
  const report = await runInvitationTest(
    { accessToken, address, guests },
    { shouldStop: () => isStopped, ...deps },
  ).finally(() => process.off("SIGINT", stop));
  print(`Permissions approved: ${scopes.map(shortScope).join(", ") || "none"}`);
  for (const { step, result, refusal, seconds } of report.steps) {
    const time = result === "not-tried" ? "" : ` (${seconds}s)`;
    const why = refusal ? `: ${said(refusal)}` : "";
    print(`${STEPS[step]}: ${RESULTS[result]}${time}${why}`);
  }
  print(
    `Invited ${report.invited} of ${guests} guests, in ${report.batches} batches of up to ${BATCH}, ${report.seconds}s.`,
  );
  if (report.stopped) print(`Google stopped it: ${said(report.stopped)}`);
  if (report.interrupted) print("Stopped because you asked.");
  if (report.calendarLeft)
    print(
      `The test calendar may still be there. Delete "${TEST_CALENDAR}" in the calendar account.`,
    );
  return (
    !report.calendarLeft &&
    report.steps.every(({ result }) => result === "worked")
  );
}
