import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { WithTotalsShapes } from "@/app/(app)/(shell)/money/loading-shape.tsx";

let address = "/money";
vi.mock("next/navigation", () => ({
  usePathname: () => address.split("?")[0],
  useSearchParams: () => new URLSearchParams(address.split("?")[1]),
}));
// The totals' button saves through a server action, which nothing here calls.
vi.mock("@/app/(app)/(shell)/money/actions.ts", () => ({}));

const shapesAt = (path: string) => {
  address = path;
  return renderToStaticMarkup(
    createElement(WithTotalsShapes, null, "the table"),
  );
};

it.each([
  "/money",
  "/money?term=fall-2026",
  "/money?term=fall-2026&tab=dues-and-fees",
])("holds the totals' place while %s loads", (path) => {
  expect(shapesAt(path)).toContain('<aside aria-label="Totals"');
});

it.each([
  "/money?tab=ledger",
  "/money/budgets?term=fall-2026",
  "/money/late-fees",
])("holds no place for totals while %s loads", (path) => {
  expect(shapesAt(path)).toBe("the table");
});
