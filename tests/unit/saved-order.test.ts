import { expect, it } from "vitest";
import { whenSavedOrderChanges } from "../../lib/saved-order.ts";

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
  ).toEqual({ picked: ["pledge", "active"], sent: [], behind: false });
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
  expect(first).toEqual({ picked: second, sent: [second], behind: false });
  expect(
    whenSavedOrderChanges({
      from: ["pledge", "active", "alumni"],
      saved: second,
      picked: ["active"],
      sent: first.sent,
      listed: all,
    }),
  ).toEqual({ picked: ["active"], sent: [], behind: false });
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
  ).toEqual({ picked: ["active"], sent: [], behind: true });
});
