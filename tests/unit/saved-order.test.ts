import { expect, it } from "vitest";
import { whenSavedOrderChanges, withSent } from "../../lib/saved-order.ts";

// Each starts from the saved order pledge, active, with alumni added and saved.
const start = {
  from: ["pledge", "active"],
  sent: [["pledge", "active", "alumni"]],
};
const without = (gone: string) => (order: string[]) =>
  order.filter((id) => id !== gone);
const all = (order: string[]) => order;

it("keeps a change made after the save when a type was deleted before the page showed it", () => {
  expect(
    whenSavedOrderChanges({
      ...start,
      saved: ["pledge", "alumni"],
      picked: ["pledge", "active"],
      listed: without("active"),
    }),
  ).toEqual({
    picked: ["pledge", "active"],
    sent: [],
    settled: true,
    behind: false,
  });
});

it("keeps what's picked when the first of two saves shows before the second", () => {
  const second = ["pledge", "active"];
  const first = whenSavedOrderChanges({
    ...start,
    saved: ["pledge", "active", "alumni"],
    picked: second,
    sent: [...start.sent, second],
    listed: all,
  });
  expect(first).toEqual({
    picked: second,
    sent: [second],
    settled: true,
    behind: false,
  });
  expect(
    whenSavedOrderChanges({
      from: ["pledge", "active", "alumni"],
      saved: second,
      picked: ["active"],
      sent: first.sent,
      listed: all,
    }),
  ).toEqual({ picked: ["active"], sent: [], settled: true, behind: false });
});

it("says someone else saved the same order when none of this form's saves is waiting", () => {
  expect(
    whenSavedOrderChanges({
      ...start,
      saved: ["pledge", "active", "alumni"],
      picked: ["active"],
      sent: [],
      listed: all,
    }),
  ).toEqual({ picked: ["active"], sent: [], settled: false, behind: true });
});

it("says someone else saved the order this form sent twice, once the page has shown it", () => {
  const { from, sent } = start;
  const [added] = sent;
  // The first try's answer was lost, so the same order is sent again.
  const waiting = withSent(withSent([], from, added), from, added);
  const shown = whenSavedOrderChanges({
    saved: added,
    from,
    picked: added,
    sent: waiting,
    listed: all,
  });
  // Later, someone else saves another order and then this one again.
  expect(
    whenSavedOrderChanges({
      from,
      saved: added,
      picked: ["active"],
      sent: shown.sent,
      listed: all,
    }).behind,
  ).toBe(true);
});

it("doesn't remember a save of the order the page already shows", () => {
  expect(withSent([], start.from, start.from)).toEqual([]);
});
