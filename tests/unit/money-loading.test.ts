import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Shell } from "@/app/(app)/_shell/load.ts";
import { ShellProvider } from "@/app/(app)/_shell/nav.tsx";
import { WithTotalsShapes } from "@/app/(app)/(shell)/money/loading-shape.tsx";

let address = "/money";
vi.mock("next/navigation", () => ({
  usePathname: () => address.split("?")[0],
  useSearchParams: () => new URLSearchParams(address.split("?")[1]),
}));
// The totals' button saves through a server action, which nothing here calls.
vi.mock("@/app/(app)/(shell)/money/actions.ts", () => ({}));

type Choices = Shell["moneyTotals"];
const SHOWN: Choices = { "who-owes": "shown", "dues-and-fees": "shown" };

function shapesAt(path: string, moneyTotals: Choices = SHOWN) {
  address = path;
  return renderToStaticMarkup(
    createElement(
      ShellProvider,
      { shell: { moneyTotals } as Shell } as Parameters<
        typeof ShellProvider
      >[0],
      createElement(WithTotalsShapes, null, "the table"),
    ),
  );
}
/** Beside the table on desktop, rather than on phones alone. */
const BESIDE = "lg:grid-cols-[minmax(0,1fr)_296px]";

it.each([
  "/money",
  "/money?term=fall-2026",
  "/money?term=fall-2026&tab=dues-and-fees",
])("holds the totals' place while %s loads", (path) => {
  const html = shapesAt(path);
  expect(html).toContain('<aside aria-label="Totals"');
  expect(html).toContain(BESIDE);
});

it.each([
  "/money?tab=ledger",
  "/money/budgets?term=fall-2026",
  "/money/late-fees",
])("holds no place for totals while %s loads", (path) => {
  expect(shapesAt(path)).toBe("the table");
});

it("holds no place for totals for someone whose Money has only the ledger and budgets", () => {
  expect(shapesAt("/money", undefined)).toBe("the table");
});

it("gives the table the whole width for someone who hid that tab's totals", () => {
  const choices: Choices = { "who-owes": "hidden", "dues-and-fees": "shown" };
  expect(shapesAt("/money", choices)).not.toContain(BESIDE);
  expect(shapesAt("/money?tab=dues-and-fees", choices)).toContain(BESIDE);
});
