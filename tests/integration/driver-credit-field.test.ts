import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { asSent, EventForm } from "@/app/(app)/(shell)/events/event-form.tsx";
import { loadFormData } from "@/app/(app)/(shell)/events/form-data.ts";
import { TooltipProvider } from "@/components/ui/tooltip.tsx";
import { createEvent } from "@/server/actions/events.ts";
import { createRequirement } from "@/server/actions/requirements.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { admins, featureSwitches, members, terms } from "@/server/db/schema.ts";
import { getEvent } from "@/server/events.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { createTestDb } from "../support/db.ts";

// The event form asks for drivers' credit only while carpools are on, and
// keeps what an event already gives them while they're off.

vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  usePathname: () => "/events/new",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/app/(app)/_shell/page-frame", () => ({
  Page: ({ children }: { children: unknown }) => children,
}));
// Everything the form and what it draws import: a name left out throws.
vi.mock("@/app/(app)/(shell)/events/actions", () => ({
  create: vi.fn(),
  update: vi.fn(),
  link: vi.fn(),
  unlink: vi.fn(),
  linkPreview: vi.fn(),
  startImageUpload: vi.fn(),
  finishImageUpload: vi.fn(),
  cancel: vi.fn(),
  describeCancel: vi.fn(),
  describeDelete: vi.fn(),
  remove: vi.fn(),
  freeTime: vi.fn(),
}));

let t: Awaited<ReturnType<typeof createTestDb>>;
let memberId: string;
let savedSwitches: string | undefined;
beforeEach(async () => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  pinClock(new Date("2027-02-10T20:00:00Z"));
  await t.db.insert(terms).values({
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const [member] = await t.db
    .insert(members)
    .values({ firstName: "Riley", lastName: "Nguyen" })
    .returning();
  await t.db.insert(admins).values({ memberId: member.id });
  memberId = member.id;
});
afterEach(async () => {
  unpinClock();
  await t.close();
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  clearSwitchCache();
});

const carpools = async (state: "off" | "everyone") => {
  await t.db
    .insert(featureSwitches)
    .values({ name: "carpools", state })
    .onConflictDoUpdate({ target: featureSwitches.name, set: { state } });
  clearSwitchCache();
};
const access = async () => (await loadAccess(t.db, memberId))!;
const LABEL = "Credit for drivers";

it("asks for drivers' credit while carpools are on, and not while they're off", async () => {
  const draw = async () =>
    renderToStaticMarkup(
      // The app's shell gives every page this.
      createElement(
        TooltipProvider,
        {} as ComponentProps<typeof TooltipProvider>,
        createElement(
          EventForm,
          await loadFormData(t.db, await access(), null),
        ),
      ),
    );
  await carpools("everyone");
  expect(await draw()).toContain(LABEL);
  await carpools("off");
  const off = await draw();
  expect(off).toContain("Credit for attending");
  expect(off).not.toContain(LABEL);
});

it("keeps the drivers' credit an event has when it's saved while carpools are off", async () => {
  await carpools("off");
  const actor = { memberId };
  const service = await createRequirement(t.db, actor, {
    name: "Service",
    kind: "hours",
  });
  if (!service.ok) throw new Error(JSON.stringify(service));
  const requirementId = service.data.id;
  const made = await createEvent(t.db, actor, {
    title: "Beach cleanup",
    starts: "2027-03-02T14:00",
    ends: "2027-03-02T16:00",
    attendCredit: [{ requirementId, credit: "2h" }],
    driverCredit: [{ requirementId, credit: "1h" }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const data = await loadFormData(
    t.db,
    await access(),
    await getEvent(t.db, made.data.id),
  );
  expect(asSent(data.initial, data).driverCredit).toEqual([
    { requirementId, credit: "1h" },
  ]);
});
