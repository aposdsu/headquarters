// What cancelling an event in HQ does in Google: the chapter's calendar, its
// guests, and members' own copies. Vitest + PGlite with the fake Google.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeWorlds,
  googleWorld,
  saveSwitches,
} from "./google-world-helpers.ts";

vi.setConfig({ testTimeout: 120_000 });
beforeEach(saveSwitches);
afterEach(closeWorlds);

type World = Awaited<ReturnType<typeof googleWorld>>;

/**
 * HQ deleted the event at Google and had Google email the guests. Google
 * emails only for a delete that removes something, so a repeat tells nobody.
 */
function expectDeletedTellingGuests(w: World, id: string) {
  const told = w.deletesOf(id).map((c) => c.query.sendUpdates);
  expect(told.length).toBeGreaterThan(0);
  expect(told.filter((v) => v !== "all")).toEqual([]);
}

/** An event with a guest, already in Google. */
async function publishedWorld() {
  const w = await googleWorld();
  const id = await w.event();
  const guestId = await w.addGuest(id);
  await w.deliver();
  expect(w.onChapter(id)?.event.attendees).toHaveLength(1);
  return { w, id, guestId };
}

describe("Cancelled events on the chapter's Google calendar", () => {
  it("Confirm cancelling an event takes it off the chapter's Google calendar when the outbox delivers, with Google emailing its guests, and HQ keeps it marked cancelled", async () => {
    const { w, id } = await publishedWorld();

    await w.cancel(id);
    // It goes through the outbox, not while the organiser waits.
    expect(w.deletesOf(id)).toHaveLength(0);
    await w.deliver();

    expect(w.onChapter(id)).toBeNull();
    expectDeletedTellingGuests(w, id);
    expect((await w.get(id)).cancelled).not.toBeNull();
  });

  it("Confirm delivering a cancellation a second time asks nothing more of Google, so guests are never emailed twice", async () => {
    const { w, id } = await publishedWorld();
    await w.cancel(id);
    await w.deliver();
    const sent = w.api.changes().length;

    await w.deliver();
    // Cancelling again changes nothing either.
    await w.cancel(id);
    await w.deliver();

    expectDeletedTellingGuests(w, id);
    expect(w.api.changes()).toHaveLength(sent);
  });

  it("Confirm cancelling an event that's already gone from Google counts as done", async () => {
    const { w, id } = await publishedWorld();
    w.api.remove(id.replaceAll("-", ""));

    await w.cancel(id);
    await w.deliver(); // fails on any outbox row left unfinished

    expectDeletedTellingGuests(w, id);
    expect(w.onChapter(id)).toBeNull();
    const sent = w.api.changes().length;
    await w.deliver();
    expect(w.api.changes()).toHaveLength(sent);
  });

  it("Confirm a create still queued when the event is cancelled never puts it on Google, and its guest is never invited", async () => {
    const w = await googleWorld();
    const id = await w.event();
    await w.addGuest(id);

    await w.cancel(id);
    await w.deliver();

    expect(w.writesOf(id)).toEqual([]);
    expect(w.onChapter(id)).toBeNull();
  });

  it("Confirm a change and a guest added just before the cancel don't bring the event back when they're delivered", async () => {
    const { w, id } = await publishedWorld();
    await w.must(
      w.actions.updateEvent(w.db, w.admin.as, {
        ...w.eventInput({ title: "Beach cleanup, moved" }),
        id,
      }),
    );
    await w.addGuest(id, "late@example.com");
    const writes = w.writesOf(id).length;

    await w.cancel(id);
    await w.deliver();

    expect(w.onChapter(id)).toBeNull();
    expect(w.writesOf(id)).toHaveLength(writes);
    expectDeletedTellingGuests(w, id);
  });

  it("Confirm changing a guest or the event after the cancel has gone out doesn't put it back on Google", async () => {
    const { w, id, guestId } = await publishedWorld();
    await w.cancel(id);
    await w.deliver();
    expect(w.onChapter(id)).toBeNull();
    const writes = w.writesOf(id).length;

    await w.must(
      w.actions.setGuestAnswer(w.db, w.admin.as, { guestId, answer: "yes" }),
    );
    // Whether HQ lets a cancelled event be edited is not what's tested here.
    await w.actions.updateEvent(w.db, w.admin.as, {
      ...w.eventInput({ title: "Beach cleanup, moved" }),
      id,
    });
    await w.deliver();
    await w.must(w.actions.removeGuest(w.db, w.admin.as, { guestId }));
    await w.deliver();

    expect(w.writesOf(id)).toHaveLength(writes);
    expect(w.onChapter(id)).toBeNull();
  });

  it("Confirm cancelling this and later dates of a repeating event takes only those off Google and members' calendars", async () => {
    const w = await googleWorld();
    const m = await w.connected();
    const first = await w.event({
      repeat: { every: 1, unit: "week", days: ["TU"], ends: { after: 4 } },
    });
    const { seriesId } = await w.get(first);
    const dates = (
      (await w.db.select().from(w.s.events)) as {
        id: string;
        seriesId: string | null;
        startsAt: Date;
      }[]
    )
      .filter((e) => e.seriesId === seriesId)
      .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
      .map((e) => e.id);
    expect(dates).toHaveLength(4);
    for (const id of dates) await w.signUp(m, id);
    await w.deliver();

    await w.cancel(dates[2]!, "following");
    await w.deliver();

    const there = dates.map((id) => w.onChapter(id) !== null);
    expect(there).toEqual([true, true, false, false]);
    const copies = dates.map((id) => w.copyOf(id, m) !== null);
    expect(copies).toEqual([true, true, false, false]);
  });

  it("Confirm cancelling one linked event takes only that one off Google and members' calendars", async () => {
    const w = await googleWorld();
    const m = await w.connected();
    const one = await w.event({ title: "Blood drive setup" });
    const two = await w.event({
      title: "Blood drive",
      starts: "2027-03-03T14:00",
      ends: "2027-03-03T16:00",
    });
    await w.must(
      w.actions.linkEvents(w.db, w.admin.as, {
        eventIds: [one, two],
        name: "Blood drive weekend",
      }),
    );
    await w.signUp(m, one);
    await w.signUp(m, two);
    await w.deliver();

    await w.cancel(one);
    await w.deliver();

    expect(w.onChapter(one)).toBeNull();
    expect(w.copyOf(one, m)).toBeNull();
    expect(w.onChapter(two)).not.toBeNull();
    expect(w.copyOf(two, m)).not.toBeNull();
  });

  it("Confirm cancelling after the event has started, with the chapter allowing it, takes it off Google and members' calendars", async () => {
    const w = await googleWorld();
    const m = await w.connected();
    const id = await w.event();
    await w.addGuest(id);
    await w.signUp(m, id);
    await w.deliver();
    expect(w.copyOf(id, m)).not.toBeNull();
    await w.must(
      w.actions.changeChapterSettings(w.db, w.admin.as, {
        cancelAfterStart: true,
      }),
    );
    // After the event's 14:00 start (the chapter's time zone is UTC here).
    w.clock.pinClock(new Date("2027-03-02T23:00:00Z"));

    await w.cancel(id);
    await w.deliver();

    expect(w.onChapter(id)).toBeNull();
    expectDeletedTellingGuests(w, id);
    expect(w.copyOf(id, m)).toBeNull();
  });

  it("Confirm the daily check takes a cancelled event that's still on Google off it, telling its guests once", async () => {
    const { w, id } = await publishedWorld();
    // Cancelled while HQ wasn't keeping Google in step: nothing was queued.
    await w.setSwitch("google-calendars", "off");
    await w.cancel(id);
    await w.setSwitch("google-calendars", "everyone");
    await w.deliver();
    expect(w.onChapter(id)).not.toBeNull();

    await w.checkDaily();
    await w.deliver();
    await w.checkDaily();
    await w.deliver();

    expect(w.onChapter(id)).toBeNull();
    expectDeletedTellingGuests(w, id);
  });

  it("Confirm the daily check removes a cancelled event someone restored in Google", async () => {
    const { w, id } = await publishedWorld();
    const before = w.onChapter(id)!.event;
    await w.cancel(id);
    await w.deliver();
    expect(w.onChapter(id)).toBeNull();
    w.api.put(w.api.calendar("Service")!.id, before);

    await w.checkDaily();
    await w.deliver();

    expect(w.onChapter(id)).toBeNull();
    expect(w.deletesOf(id).at(-1)?.query.sendUpdates).toBe("all");
  });

  it("Confirm the daily check never puts a cancelled event back on Google", async () => {
    const { w, id } = await publishedWorld();
    await w.cancel(id);
    await w.deliver();
    const writes = w.writesOf(id).length;

    await w.checkDaily();
    await w.deliver();

    expect(w.writesOf(id)).toHaveLength(writes);
    expect(w.onChapter(id)).toBeNull();
  });
});

describe("Cancelled events and members' own Google Calendars", () => {
  it("Confirm cancelling an event removes every member's copy and leaves their other events", async () => {
    const w = await googleWorld();
    const a = await w.connected();
    const b = await w.connected();
    const id = await w.event();
    const other = await w.event({ title: "Food bank" });
    for (const m of [a, b]) await w.signUp(m, id);
    await w.signUp(a, other);
    await w.deliver();
    expect(w.copyOf(id, a)).not.toBeNull();
    expect(w.copyOf(id, b)).not.toBeNull();

    await w.cancel(id);
    await w.deliver();

    expect(w.copyOf(id, a)).toBeNull();
    expect(w.copyOf(id, b)).toBeNull();
    expect(w.copyOf(other, a)).not.toBeNull();
    expect((await w.records(b.id)).copies).toEqual([]);
  });

  it("Confirm an add still queued when the event is cancelled adds nothing to the member's calendar", async () => {
    const w = await googleWorld();
    const m = await w.connected();
    const id = await w.event();
    await w.signUp(m, id);

    await w.cancel(id);
    await w.deliver();

    expect(w.copyOf(id, m)).toBeNull();
    expect(
      w.api.changes().filter((c) => c.path.includes(m.personal)),
    ).not.toContainEqual(expect.objectContaining({ method: "PUT" }));
    expect((await w.records(m.id)).copies).toEqual([]);
  });

  it("Confirm the catch-up offer and its button leave cancelled events out", async () => {
    const w = await googleWorld();
    const m = await w.member();
    const kept = await w.event({ title: "Food bank" });
    const gone = await w.event();
    await w.signUp(m, kept);
    await w.signUp(m, gone);
    await w.deliver();
    await w.connect(m);
    await w.cancel(gone);
    await w.deliver();

    expect((await w.catchUpOffer(m.id))?.count).toBe(1);
    const added = await w.must(w.actions.addSignedUpEvents(w.db, m.as, {}));
    expect(added.added).toBe(1);
    await w.deliver();
    expect(w.copyOf(kept, m)).not.toBeNull();
    expect(w.copyOf(gone, m)).toBeNull();
  });
});
