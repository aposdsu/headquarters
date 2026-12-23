import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Shell } from "@/app/(app)/_shell/load.ts";
import { ShellProvider } from "@/app/(app)/_shell/nav.tsx";
import { BesideTotals } from "@/app/(app)/(shell)/money/loading-shape.tsx";
import { lastSeen, opening } from "@/app/(app)/(shell)/money/totals.tsx";

// The totals' button saves through a server action, which nothing here calls.
vi.mock("@/app/(app)/(shell)/money/actions.ts", () => ({}));

beforeEach(() => {
  lastSeen.clear();
  opening.tab = null;
});

const loading = (seesDues = true) =>
  renderToStaticMarkup(
    createElement(
      ShellProvider,
      { shell: { seesDues } as Shell } as Parameters<typeof ShellProvider>[0],
      createElement(BesideTotals, null, "the table"),
    ),
  );
/** Beside the table on desktop, rather than on phones alone. */
const BESIDE = "lg:grid-cols-[minmax(0,1fr)_var(--side-column)]";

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

it("follows the tab being opened: none for the Ledger, and Dues and fees' own choice", () => {
  opening.tab = "ledger";
  expect(loading()).toBe("the table");
  lastSeen.set("dues-and-fees", "hidden");
  opening.tab = "dues-and-fees";
  expect(loading()).not.toContain(BESIDE);
  opening.tab = "who-owes";
  expect(loading()).toContain(BESIDE);
});
