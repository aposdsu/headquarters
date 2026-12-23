import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Shell } from "@/app/(app)/_shell/load.ts";
import { ShellProvider } from "@/app/(app)/_shell/nav.tsx";
import { BesideTotals } from "@/app/(app)/(shell)/money/loading-shape.tsx";
import { lastSeen } from "@/app/(app)/(shell)/money/totals.tsx";

// The totals' button saves through a server action, which nothing here calls.
vi.mock("@/app/(app)/(shell)/money/actions.ts", () => ({}));

beforeEach(() => lastSeen.clear());

const loading = (seesDues = true) =>
  renderToStaticMarkup(
    createElement(
      ShellProvider,
      { shell: { seesDues } as Shell } as Parameters<typeof ShellProvider>[0],
      createElement(BesideTotals, null, "the table"),
    ),
  );
/** Beside the table on desktop, rather than on phones alone. */
const BESIDE = "lg:grid-cols-[minmax(0,1fr)_296px]";

it("holds the totals' place while Money loads", () => {
  expect(loading()).toContain('<aside aria-label="Totals"');
  expect(loading()).toContain(BESIDE);
});

it("holds no place for totals for someone whose Money has only the ledger and budgets", () => {
  expect(loading(false)).toBe("the table");
});

it("gives the table the whole width for someone who hid the totals", () => {
  lastSeen.set("dues-and-fees", "hidden");
  expect(loading()).toContain(BESIDE);
  lastSeen.set("who-owes", "hidden");
  expect(loading()).not.toContain(BESIDE);
});
