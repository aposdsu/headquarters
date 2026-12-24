import { expect, it } from "vitest";
import { takeBack } from "../../load/judge.ts";
import { CHATS, schedule } from "../../load/schedule.ts";

const A_SECOND = 10;
const A_MINUTE = 60 * A_SECOND;

/** The most messages any one member sends within any 60 seconds. */
function busiest(plan: readonly { from: number }[]): number {
  const inMinute = new Map<number, number>();
  let most = 0;
  for (const [i, { from }] of plan.entries()) {
    const now = (inMinute.get(from) ?? 0) + 1;
    inMinute.set(from, now);
    most = Math.max(most, now);
    if (i >= A_MINUTE - 1) {
      const old = plan[i - A_MINUTE + 1].from;
      inMinute.set(old, inMinute.get(old)! - 1);
    }
  }
  return most;
}

it("has nobody send more than 20 messages in any 60 seconds, however long it runs", () => {
  for (const seconds of [10, 60, 90, 300, 1_800])
    expect(
      busiest(schedule(seconds * A_SECOND)),
      `${seconds} s`,
    ).toBeLessThanOrEqual(20);
});

it("sends half to the chat with everybody and the rest to the same small chats", () => {
  const plan = schedule(300 * A_SECOND);
  expect(plan.filter(({ chat }) => chat === 0)).toHaveLength(1_500);
  for (const [i, { chat, from }] of plan.entries()) {
    expect(chat).toBe(i % 2 === 0 ? 0 : 1 + (i % 40));
    expect(CHATS[chat]).toContain(from);
  }
});

it("doesn't count a refused message's deliveries as ones to arrive", () => {
  const sent = new Map([
    ["kept", { to: new Set(["a"]) }],
    ["refused", { to: new Set(["a", "b", "c"]) }],
  ]);
  const deliveries = { expected: 4, lost: 0, doubled: 0, unexpected: 0 };
  takeBack(sent, deliveries, "refused");
  expect(deliveries.expected).toBe(1);
  expect([...sent.keys()]).toEqual(["kept"]);
});
