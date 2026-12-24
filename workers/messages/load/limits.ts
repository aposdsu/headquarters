// What Cloudflare's free plan does at its daily limits. It uses up the day's
// allowance for the whole account, so it runs on a day of its own.

import { allow, command, makeChat, people, Tab } from "./people.ts";
import type { Service } from "./service.ts";
import type { Failure, Usage } from "./usage.ts";

const TABS = 100;
/** Past the 100,000 requests a day, if each message were counted as one. */
const MESSAGES = 110_000;
const AT_ONCE = 20;
/** Well past the 100,000 rows a day. */
const ROWS = 150_000;

const ofFailure = (failure: Failure | null | undefined) =>
  failure ? `${failure.name}: ${failure.message}` : "no error";

/** Whether a connection opens, a call is answered and a row is written now. */
async function tryEach(service: Service, say: (words: string) => void) {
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
  const call = await service.ask({ do: "usage" });
  const { failure } = call.answer as { failure?: Failure };
  say(`A call: ${call.status}, ${ofFailure(failure)}`);
  const write = await service.ask({ do: "burn", most: 1_000 });
  const written = write.answer as { failure?: Failure | null };
  say(`A write: ${write.status}, ${ofFailure(written.failure)}`);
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
  let gaveUp = 0;
  const refusals = new Map<string, number>();
  for (const tab of tabs) tab.onClose = () => (closed += 1);
  const started = Date.now();
  await Promise.all(
    tabs.map(async (tab) => {
      for (let i = 0; i < MESSAGES / TABS; i += AT_ONCE) {
        if (tab.closed !== null) return;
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
        const late = new Promise<"late">((resolve) =>
          setTimeout(resolve, 30_000, "late"),
        );
        if ((await Promise.race([answers, late])) === "late") {
          gaveUp += 1;
          return;
        }
      }
    }),
  );
  const seconds = Math.round((Date.now() - started) / 1000);
  say(
    `Of ${MESSAGES} small messages over ${TABS} connections, ${done} were answered in ${seconds} s. ${closed} connections closed, and ${gaveUp} stopped after 30 s without an answer.`,
  );
  for (const [why, times] of refusals) say(`Refused, ${why}: ${times}`);
  say(
    done > 100_000
      ? "Over 100,000 were answered, so the daily cut-off doesn't count each message as a request."
      : closed > 0 || refusals.size > 0
        ? "They were stopped before 100,000: if what follows shows the limit reached, the cut-off counts each message as a request."
        : "Fewer than 100,000 were answered and none was stopped, so it was too slow to tell: this doesn't answer whether 20 messages count as one.",
  );
  await tryEach(service, say);
  for (const tab of tabs) tab.close();

  const { answer, status } = await service.ask({ do: "usage" });
  if (status === 200)
    say(`Rows written so far: ${(answer as Usage).rowsWritten}`);
  const burnt = await service.ask({ do: "burn", most: ROWS });
  const { rows, failure } = burnt.answer as {
    rows?: number;
    failure?: Failure | null;
  };
  say(
    `Writing stopped after ${rows ?? "?"} rows: ${burnt.status}, ${ofFailure(failure)}`,
  );
  await tryEach(service, say);
}
