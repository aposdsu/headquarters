// Whether the moved clock holds everywhere the service goes by the time: what's
// signed, when a message was sent, a phone that went quiet, access running out,
// and a service that's stopped and started again. Everything else about a
// rehearsed week rests on it.

import { setTimeout as wait } from "node:timers/promises";
import { CLOSED } from "../../../lib/messages/contract.ts";
import { allow, command, makeChat, people, Tab } from "./people.ts";
import type { Service } from "./service.ts";
import type { Check } from "./judge.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const STEP = 40_000;
const STEPS = 4;
/** How the service closes a phone it has lost. */
const LOST = 1001;

const within = async (ms: number, holds: () => boolean) => {
  for (let i = 0; i < ms / 100 && !holds(); i += 1) await wait(100);
  return holds();
};

export async function checkClock(service: Service): Promise<Check[]> {
  const checks: Check[] = [];
  const check = (name: string, passed: boolean, found: string) =>
    checks.push({ name, passed, found });
  const members = people(3);
  const [ann, ben, cat] = members;
  await allow(service, members);
  const { chatId } = await makeChat(service, members);
  const send = async (tab: Tab) => {
    const event = await tab.ask(
      command("send", { chatId, messageId: crypto.randomUUID(), text: "Hi" }),
    );
    return event.type === "sent" ? event : null;
  };

  const phone = await Tab.open(service, ann);
  await phone.ask(command("visible", { visible: true, messages: true }));
  const hidden = await Tab.open(service, ben);
  await hidden.ask(command("visible", { visible: false, messages: true }));
  const first = await send(phone);

  // Past the service's look for lost phones, which comes every 2 minutes. A tab
  // on screen pings every 45 seconds, so in longer steps this one would be lost.
  for (let i = 0; i < STEPS; i += 1) {
    await service.moveOn(STEP);
    phone.ping();
    await wait(500);
  }
  check(
    "Nearly 3 minutes on, a tab on screen that kept pinging is still open",
    phone.closed === null,
    `closed: ${phone.closed}`,
  );

  await service.moveOn(4 * MINUTE);
  const lost = await within(10_000, () => phone.closed !== null);
  check(
    "4 minutes on without a ping, it's closed as lost, and the hidden one isn't",
    lost && phone.closed === LOST && hidden.closed === null,
    `on screen: ${phone.closed}, hidden: ${hidden.closed}`,
  );

  await service.moveOn(24 * HOUR);
  const old = await within(10_000, () => hidden.closed !== null);
  check(
    "A day on, the hidden one's 12 hours are over",
    old && hidden.closed === CLOSED.signInAgain,
    `closed: ${hidden.closed}`,
  );

  const back = await Tab.open(service, cat);
  const second = await send(back);
  const apart = second && first ? second.at - first.at : NaN;
  check(
    "What's sent then is as much later as the clock was moved",
    Math.abs(apart - STEPS * STEP - 4 * MINUTE - 24 * HOUR) < MINUTE,
    `${(apart / HOUR).toFixed(2)} hours`,
  );

  await service.restart();
  check(
    "Stopping the service closes its connections",
    await within(5_000, () => back.closed !== null),
    `closed: ${back.closed}`,
  );
  const again = await Tab.open(service, cat);
  const opened = await again.ask(command("open", { chatId }));
  const kept = opened.type === "chat" ? opened.items.length : 0;
  const third = await send(again);
  check(
    "Started again, it has both messages, and the time goes on from there",
    kept === 2 && !!third && !!second && third.at >= second.at,
    `${kept} messages, ${third && second ? third.at - second.at : NaN} ms later`,
  );
  again.close();
  return checks;
}
