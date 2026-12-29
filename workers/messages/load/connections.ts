// Holds 100 connections open on one existing chat and sends small messages over
// them, to see whether the daily cut-off counts 20 messages over a connection as
// one request. A small message is kept on its connection and writes no row, so
// this writes almost nothing: only the chat's setup.

import { allow, command, makeChat, people, Tab } from "./people.ts";
import type { Service } from "./service.ts";
import type { Usage } from "./usage.ts";
import { asked, countNow } from "./limits.ts";

export const CONNECTIONS = 100;
/** Past the 100,000 requests a day, if each message were counted as one. */
export const DEFAULT_MESSAGES = 110_000;
const AT_ONCE = 20;
const GIVE_UP_MS = 15 * 60_000;

export async function holdConnections(
  service: Service,
  messages: number,
  say: (words: string) => void,
): Promise<void> {
  const members = people(CONNECTIONS);
  let tabs: Tab[];
  try {
    await allow(service, members);
    await makeChat(service, members);
    tabs = await Promise.all(members.map((who) => Tab.open(service, who)));
  } catch (error) {
    say(
      `Couldn't set up the chat, so nothing was measured: ${(error as Error).message}`,
    );
    return;
  }
  let done = 0;
  let closed = 0;
  const refusals = new Map<string, number>();
  for (const tab of tabs) tab.onClose = () => (closed += 1);
  // A restart forgets the count, and changes when it says it started.
  const first = await asked(service, { do: "usage" });
  const before = first.status === 200 ? (first.answer as Usage).started : null;
  const until = Date.now() + GIVE_UP_MS;
  let slow = 0;
  await Promise.all(
    tabs.map(async (tab, index) => {
      // The messages are shared out exactly, the first few connections taking
      // the remainder.
      const mine =
        Math.floor(messages / CONNECTIONS) +
        (index < messages % CONNECTIONS ? 1 : 0);
      for (let sent = 0; sent < mine; sent += AT_ONCE) {
        if (tab.closed !== null || Date.now() > until) return;
        const batch = Math.min(AT_ONCE, mine - sent);
        // It's kept on the connection, so it writes no row.
        const answers = Promise.all(
          Array.from({ length: batch }, () =>
            tab
              .ask(command("visible", { visible: true, messages: false }))
              .then((event) => {
                if (event.type === "done") done += 1;
                else if (event.type === "refused")
                  refusals.set(event.why, (refusals.get(event.why) ?? 0) + 1);
              }),
          ),
        );
        // A batch that isn't answered in a minute, for instance because its
        // connection closed, doesn't stop the run: what counts is what arrives.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<"late">((resolve) => {
          timer = setTimeout(resolve, 60_000, "late");
        });
        if ((await Promise.race([answers, late])) === "late") slow += 1;
        clearTimeout(timer);
      }
    }),
  );
  say(
    `Of ${messages} small messages over ${CONNECTIONS} connections, ${done} were answered, and ${closed} connections closed. ${slow} times, a batch took over a minute to be answered.`,
  );
  for (const [why, times] of refusals) say(`Refused, ${why}: ${times}`);
  const usage = await countNow(service);
  const received = usage && usage.started === before ? usage.received : null;
  say(
    received === null
      ? "The object can't say how many reached it: it was restarted or didn't answer."
      : `${received} reached the object.`,
  );
  if (usage) say(`Rows written: ${usage.rowsWritten}`);
  const after = await asked(service, { do: "usage" });
  say(`Calls still answer afterwards: ${after.status === 200 ? "yes" : "no"}`);
  say(
    "The throwaway copy is deleted afterwards, so check the live copy and the previews' copy a few hours later, or Cloudflare's email to the account: if calls are refused then, the cut-off counted the messages sent here.",
  );
  for (const tab of tabs) tab.close();
}
