import { expect, it } from "vitest";
import { missed, pageAt } from "@/scripts/opened-pages.ts";

// Whether a change to a page would have run every spec that really opened it.

const HOME = "app/(app)/(shell)/page.tsx";
const LIST = "app/(app)/(shell)/events/page.tsx";
const NEW = "app/(app)/(shell)/events/new/page.tsx";
const ONE = "app/(app)/(shell)/events/[id]/page.tsx";
const PAGES = [HOME, LIST, ONE, NEW];

it("finds the page an address opened, an outright name before an id", () => {
  expect(pageAt("/events", PAGES)).toBe(LIST);
  expect(pageAt("/events/new", PAGES)).toBe(NEW);
  expect(pageAt("/events/4f1c", PAGES)).toBe(ONE);
  expect(pageAt("/nowhere", PAGES)).toBeNull();
});

it("names the specs a change to a page wouldn't run, once each", () => {
  const picks: Record<string, "all" | string[]> = {
    [HOME]: [],
    [LIST]: ["tests/acceptance/events.spec.ts"],
    [NEW]: "all",
    [ONE]: [],
  };
  const opened = [
    { spec: "events.spec.ts", path: "/events" },
    { spec: "tasks.spec.ts", path: "/events" },
    { spec: "tasks.spec.ts", path: "/events" },
    { spec: "tasks.spec.ts", path: "/events/new" },
    { spec: "carpools.spec.ts", path: "/events/4f1c" },
    // Every signed-in test goes through home, so it's left out.
    { spec: "carpools.spec.ts", path: "/" },
  ];
  expect(missed(opened, PAGES, (page) => ({ specs: picks[page]! }))).toEqual(
    new Map([
      [LIST, ["tasks.spec.ts"]],
      [ONE, ["carpools.spec.ts"]],
    ]),
  );
});
