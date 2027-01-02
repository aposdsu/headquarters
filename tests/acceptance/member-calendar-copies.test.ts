// Members' own copies of events in their Google Calendar, where no screen is
// needed: volunteering to chair, deleting an event, and what HQ forgets on
// disconnecting. Vitest + PGlite with the fake Google.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeWorlds,
  googleWorld,
  saveSwitches,
} from "./google-world-helpers.ts";

vi.setConfig({ testTimeout: 120_000 });
beforeEach(saveSwitches);
afterEach(closeWorlds);

describe("Volunteering to chair and members' Google Calendars", () => {
  it("Confirm volunteering to chair adds the event to the member's Google Calendar, once", async () => {
    const w = await googleWorld();
    const m = await w.connected();
    const id = await w.event({ volunteerChairs: 2 });
    await w.deliver();

    await w.must(w.actions.volunteerToChair(w.db, m.as, { id }));
    await w.must(w.actions.volunteerToChair(w.db, m.as, { id }));
    await w.deliver();

    expect(w.copyOf(id, m)?.calendar).toBe("Personal");
    expect((await w.records(m.id)).copies).toHaveLength(1);
  });

  it("Confirm volunteering to chair after cancelling a sign-up adds the event back to the member's Google Calendar", async () => {
    const w = await googleWorld();
    const m = await w.connected();
    const id = await w.event({ volunteerChairs: 2 });
    await w.signUp(m, id);
    await w.deliver();
    await w.must(w.actions.cancelEventSignUp(w.db, m.as, { id }));
    await w.deliver();
    expect(w.copyOf(id, m)).toBeNull();

    await w.must(w.actions.volunteerToChair(w.db, m.as, { id }));
    await w.deliver();

    expect(w.copyOf(id, m)).not.toBeNull();
  });
});

describe("Deleted events in Google", () => {
  it("Confirm deleting an event removes it from the chapter's Google calendar and from members' calendars", async () => {
    const w = await googleWorld();
    const m = await w.connected();
    const id = await w.event();
    await w.addGuest(id);
    await w.signUp(m, id);
    await w.deliver();
    expect(w.onChapter(id)).not.toBeNull();
    expect(w.copyOf(id, m)).not.toBeNull();

    await w.cancel(id);
    await w.must(w.actions.deleteEvent(w.db, w.admin.as, { id }));
    await w.deliver();

    expect(w.onChapter(id)).toBeNull();
    expect(w.copyOf(id, m)).toBeNull();
  });
});

/** Two connected members with a copy each, the first having chosen a calendar. */
async function copiedWorld() {
  const w = await googleWorld();
  const m = await w.connected();
  const other = await w.connected();
  await w.must(
    w.actions.setAddSignedUpEvents(w.db, m.as, {
      on: true,
      calendarId: m.classes,
    }),
  );
  await w.must(
    w.actions.setAddSignedUpEvents(w.db, other.as, {
      on: true,
      calendarId: other.classes,
    }),
  );
  const id = await w.event();
  await w.signUp(m, id);
  await w.signUp(other, id);
  await w.deliver();
  const before = await w.records(m.id);
  expect(before.adding).toHaveLength(1);
  expect(before.copies).toHaveLength(1);
  return { w, m, other, id };
}

/** HQ holds nothing about the member's calendar, and their copy stays in Google. */
async function expectForgotten({
  w,
  m,
  other,
  id,
}: Awaited<ReturnType<typeof copiedWorld>>) {
  expect(await w.records(m.id)).toEqual({ adding: [], copies: [] });
  await w.deliver();
  expect(w.copyOf(id, m)?.calendar).toBe("CS classes");
  const kept = await w.records(other.id);
  expect(kept.adding).toHaveLength(1);
  expect(kept.copies).toHaveLength(1);
}

describe("Forgetting a member's Google Calendar", () => {
  it("Confirm disconnecting Google Calendar deletes HQ's record of the chosen calendar, the setting and where each copy is, and leaves the copies in Google", async () => {
    const world = await copiedWorld();
    const { w, m } = world;

    await w.must(w.actions.disconnectGoogleCalendar(w.db, m.as, {}));

    await expectForgotten(world);
  });

  it("Confirm deleting a member's account deletes HQ's record of the chosen calendar, the setting and where each copy is, and leaves the copies in Google", async () => {
    const world = await copiedWorld();
    const { w, m } = world;

    await w.must(w.actions.deleteAccount(w.db, w.admin.as, { memberId: m.id }));

    await expectForgotten(world);
  });
});
