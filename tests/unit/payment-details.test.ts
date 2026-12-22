import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import {
  DueDates,
  HowToPay,
} from "@/app/(app)/(shell)/owe/payment-details.tsx";

const words = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replaceAll("&#x27;", "'")
    .replace(/\s+/g, " ")
    .trim();

const howToPay = (props: Partial<Parameters<typeof HowToPay>[0]> = {}) =>
  words(
    renderToStaticMarkup(
      createElement(HowToPay, {
        owedCents: 8000,
        treasurer: "Maya Chen",
        venmo: "@apo-sdsu",
        lateFee: false,
        storeOrder: false,
        ...props,
      }),
    ),
  );

it("says how much is owed in dues and fees, who to pay and on which Venmo account", () => {
  expect(howToPay()).toBe(
    "How to pay Dues and fees $80.00 Pay to Maya Chen Venmo @apo-sdsu Say what each payment is for. Payments show here once they're recorded.",
  );
});

it("names the Treasurer's position while nobody holds it, and leaves Venmo out without an account", () => {
  const text = howToPay({ treasurer: null, venmo: null });
  expect(text).toContain("Pay to The Treasurer");
  expect(text).not.toContain("Venmo");
});

it("says a late fee and a store order are paid on their own while one is owed", () => {
  expect(howToPay({ lateFee: true, storeOrder: true })).toContain(
    "Say what each payment is for. A late fee is paid on its own: paying the dues doesn't cover it. Payments show here once they're recorded. Pay for a store order from its own page.",
  );
});

it("lists each thing still to pay with its date, Overdue, or Now for one with no date", () => {
  const charge = (name: string, dueOn: string | null) => ({
    kind: "fee" as const,
    id: name,
    name,
    dueOn,
  });
  const text = words(
    renderToStaticMarkup(
      createElement(DueDates, {
        charges: [
          charge("Fall 2026 dues", "2026-10-16"),
          charge("Retreat fee", null),
          charge("Spring 2027 dues", "2027-03-19"),
        ],
        today: "2027-03-15",
      }),
    ),
  );
  expect(text).toBe(
    "Due dates Fall 2026 dues Overdue Retreat fee Now Spring 2027 dues Fri, Mar 19",
  );
});
