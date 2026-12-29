// What Cloudflare's free plan does at its daily limits. It uses up the day's
// allowance for the whole account, so it runs on a day of its own.

import { setTimeout as wait } from "node:timers/promises";
import { allow, command, makeChat, people, Tab } from "./people.ts";
import type { Service } from "./service.ts";
import type { Failure, Usage } from "./usage.ts";

const TABS = 100;
/** Past the 100,000 requests a day, if each message were counted as one. */
const MESSAGES = 110_000;
const AT_ONCE = 20;
/** Well past the 100,000 rows a day. */
const ROWS = 150_000;

export const ofFailure = (failure: Failure | null | undefined) =>
  failure ? `${failure.name}: ${failure.message}` : "no error";

/** An answer, or what went wrong when none came. */
export const asked = (service: Service, what: object) =>
  service.ask(what).catch((error: Error) => ({
    status: 0,
    answer: { failure: { name: "no answer", message: error.message } },
  }));

/**
 * What the object has counted, once it has caught up with what was sent: the
 * question waits behind them. Null when it doesn't answer in two minutes.
 */
export async function countNow(service: Service): Promise<Usage | null> {
  const until = Date.now() + 120_000;
  while (Date.now() < until) {
    const counted = await asked(service, { do: "usage" });
    if (counted.status === 200) return counted.answer as Usage;
    await wait(5_000);
  }
  return null;
}

/** Whether a connection opens, a call is answered and a row is written now. */
async function tryEach(
  service: Service,
  say: (words: string) => void,
): Promise<boolean> {
  const [who] = people(1);
  const allowed = await allow(service, [who]).then(
    () => "answered",
    (error: Error) => error.message,
  );
  say(`HQ's own call: ${allowed}`);
  const connection = await Tab.open(service, who).then(
    (tab) => {
      tab.close();
      return "opened";
    },
    (error: Error) => error.message,
  );
  say(`A connection: ${connection}`);
  const call = await asked(service, { do: "usage" });
  const { failure } = call.answer as { failure?: Failure };
  say(`A call: ${call.status}, ${ofFailure(failure)}`);
  const write = await asked(service, { do: "burn", most: 1_000 });
  const written = write.answer as { failure?: Failure | null };
  say(`A write: ${write.status}, ${ofFailure(written.failure)}`);
  return call.status === 200;
}

export async function findLimits(
  service: Service,
  say: (words: string) => void,
): Promise<void> {
  // How things stand before anything is spent, so a day already used up still
  // shows what each one answers.
  say("Before the test:");
  await tryEach(service, say);
  const members = people(TABS);
  let tabs: Tab[];
  try {
    await allow(service, members);
    await makeChat(service, members);
    tabs = await Promise.all(members.map((who) => Tab.open(service, who)));
  } catch (error) {
    say(
      `Couldn't set up the chat, so the cut-off wasn't measured: ${(error as Error).message}`,
    );
    return;
  }
  let done = 0;
  let closed = 0;
  let slow = 0;
  const refusals = new Map<string, number>();
  for (const tab of tabs) tab.onClose = () => (closed += 1);
  // A restart forgets the count, and changes when it says it started.
  const first = await asked(service, { do: "usage" });
  const before = first.status === 200 ? (first.answer as Usage).started : null;
  const started = Date.now();
  const until = started + 15 * 60_000;
  await Promise.all(
    tabs.map(async (tab) => {
      for (let i = 0; i < MESSAGES / TABS; i += AT_ONCE) {
        if (tab.closed !== null || Date.now() > until) return;
        // Each answer counts as it comes, so a slow batch still counts its own.
        const answers = Promise.all(
          Array.from({ length: AT_ONCE }, () =>
            // It's kept on the connection, so it writes no row.
            tab
              .ask(command("visible", { visible: true, messages: false }))
              .then((event) => {
                if (event.type === "done") done += 1;
                else if (event.type === "refused")
                  refusals.set(event.why, (refusals.get(event.why) ?? 0) + 1);
              }),
          ),
        );
        // Waiting for the answers keeps to the object's own pace. A batch that
        // isn't answered in a minute doesn't stop the sending: what counts is
        // what arrives.
        const late = new Promise<"late">((resolve) =>
          setTimeout(resolve, 60_000, "late"),
        );
        if ((await Promise.race([answers, late])) === "late") slow += 1;
      }
    }),
  );
  const seconds = Math.round((Date.now() - started) / 1000);
  say(
    `Of ${MESSAGES} small messages over ${TABS} connections, ${done} were answered in ${seconds} s, and ${closed} connections closed. ${slow} times, a batch took over a minute to be answered.`,
  );
  for (const [why, times] of refusals) say(`Refused, ${why}: ${times}`);
  const usage = await countNow(service);
  const received = usage && usage.started === before ? usage.received : null;
  say(
    received === null
      ? "The object can't say how many reached it: it was restarted or didn't answer."
      : `${received} reached the object.`,
  );
  const answersAfter = await tryEach(service, say);
  say(
    received === null
      ? `Without the object's count this doesn't answer whether 20 messages count as one. At least ${done} were answered.`
      : received > 100_000 && answersAfter
        ? "Over 100,000 messages reached the object and it still answers, so the daily cut-off doesn't count each message as a request."
        : received > 100_000
          ? "Over 100,000 reached the object and then it stopped answering: compare when with the requests a day."
          : closed > 0 || refusals.size > 0
            ? "They were stopped before 100,000 reached the object: if the lines above show the limit reached, the cut-off counts each message as a request."
            : "Fewer than 100,000 reached the object and none was stopped, so this doesn't answer whether 20 messages count as one.",
  );
  for (const tab of tabs) tab.close();

  const { answer, status } = await asked(service, { do: "usage" });
  if (status === 200)
    say(`Rows written so far: ${(answer as Usage).rowsWritten}`);
  const burnt = await asked(service, { do: "burn", most: ROWS });
  const { rows, failure } = burnt.answer as {
    rows?: number;
    failure?: Failure | null;
  };
  say(
    `Writing stopped after ${rows ?? "?"} rows: ${burnt.status}, ${ofFailure(failure)}`,
  );
  await tryEach(service, say);
}
