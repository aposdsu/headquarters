// Acceptance tests for telling members about new shared files. Vitest + PGlite.
//
// The interface these tests build to (written before any code):
//   Adding a shared file tells nobody at once. It saves a scheduled job (kind "file-added") that
//   waits for 5 minutes with nothing more added by that person, rounded up to the next :00, :15,
//   :30 or :45. processOutbox with the real handlers, at or after that time, makes the notifications.
//   Files one person adds within an hour of the first are one group: one line per member, updated
//   while unread. Time comes from server/clock.ts.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { startLinkPages, type LinkPages } from "./link-test-pages.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

let pages: LinkPages;
let savedSwitches: string | undefined;
beforeAll(async () => {
  pages = await startLinkPages();
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  process.env.APP_TEST_PAGES = "1";
  process.env.LINK_TEST_ADDRESS = pages.address;
});
afterAll(async () => {
  if (savedSwitches !== undefined) process.env.APP_SWITCHES = savedSwitches;
  delete process.env.APP_TEST_PAGES;
  delete process.env.LINK_TEST_ADDRESS;
  await pages.close();
});
const open: Opened[] = [];
afterEach(async () => {
  (await load("server/clock.ts")).unpinClock();
  while (open.length) await open.pop()!.close();
});

const MINUTE = 60_000;
/** The start of a quarter-hour slot, a little ahead of the real time. */
const SLOT = Math.ceil(Date.now() / (15 * MINUTE)) * 15 * MINUTE;

let linkNumber = 0;

async function world() {
  const { createTestDb } = await load("tests/support/db.ts");
  const s = await load("server/db/schema.ts");

  const clock = await load("server/clock.ts");
  const switches = await load("server/features/check.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0];

  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: day(-90),
    endsOn: day(90),
    isCurrent: true,
  });
  let n = 0;
  const member = async (): Promise<{ id: string; name: string }> => {
    n += 1;
    const row = await insert(s.members, {
      firstName: "Test",
      lastName: `Person${n}`,
      email: `person${n}@example.test`,
    });
    return { id: row.id, name: `Test Person${n}` };
  };
  const officer = async () => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    await insert(s.rolePermissions, {
      roleId: role.id,
      permission: "manage-shared-files",
    });
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  await insert(s.featureSwitches, { name: "shared-files", state: "everyone" });
  switches.clearSwitchCache();

  const actions = await load("server/actions/shared-files.ts");
  const { handlers } = await load("server/jobs/handlers.ts");
  const { processOutbox } = await load("server/jobs/outbox.ts");

  /** Sets the time, in minutes after the slot. */
  const at = (minutes: number) =>
    clock.pinClock(new Date(SLOT + minutes * MINUTE));
  /** Delivers what's due at this time. Pushes and emails stay queued rows only. */
  const deliver = async (minutes: number) => {
    at(minutes);
    const quiet = {
      ...handlers,
      push: async () => {},
      "notification-email": async () => {},
    };
    await processOutbox(db, quiet);
    await processOutbox(db, quiet);
  };
  const add = async (
    who: { id: string },
    minutes: number,
    name: string,
  ): Promise<{ id: string; slug: string }> => {
    at(minutes);
    const r = await actions.addSharedFile(
      db,
      { memberId: who.id },
      { url: `http://news.test/article?n=${++linkNumber}`, name },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const [row] = await db
      .select()
      .from(s.sharedFiles)
      .where(eq(s.sharedFiles.id, r.data.id));
    return row;
  };
  const remove = async (who: { id: string }, fileId: string) => {
    const r = await actions.removeSharedFile(
      db,
      { memberId: who.id },
      { fileId },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);
  };
  /** A member's lines about new files, with the sentence put together. */
  const lines = async (who: { id: string }) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ((await db.select().from(s.notifications)) as any[])
      .filter((r) => r.memberId === who.id && r.kind === "file-added")
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((r) => ({
        id: r.id as string,
        href: r.href as string,
        readAt: r.readAt as Date | null,
        text: (r.parts as { text: string }[]).map((p) => p.text).join(""),
      }));
  const texts = async (who: { id: string }) =>
    (await lines(who)).map((l) => l.text);
  const queued = async (kind: "push" | "notification-email") =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ((await db.select().from(s.outbox)) as any[]).filter(
      (r) => r.kind === kind,
    );
  /** Turns this kind's email and push on for the member, with a device to push to. */
  const wantsAll = async (who: { id: string }) => {
    // Pushes and emails go only to members who've signed in.
    const account = await insert(s.accounts, {
      id: `account-${who.id}`,
      name: "Test",
      email: `${who.id}@example.test`,
    });
    await db
      .update(s.members)
      .set({ accountId: account.id })
      .where(eq(s.members.id, who.id));
    for (const channel of ["email", "push"]) {
      await insert(s.notificationChoices, {
        memberId: who.id,
        kind: "file-added",
        channel,
        enabled: true,
      });
    }
    await insert(s.pushSubscriptions, {
      memberId: who.id,
      endpoint: `https://push.example.test/${who.id}`,
      p256dh: "key",
      auth: "auth",
    });
  };
  const markRead = async (who: { id: string }) =>
    db
      .update(s.notifications)
      .set({ readAt: clock.now() })
      .where(eq(s.notifications.memberId, who.id));

  return {
    db,
    s,
    eq,
    insert,
    switches,
    member,
    officer,
    at,
    deliver,
    add,
    remove,
    lines,
    texts,
    queued,
    wantsAll,
    markRead,
  };
}

describe("When members are told about a new shared file", () => {
  it("Confirm adding a shared file notifies, pushes and emails nobody at once", async () => {
    const w = await world();
    const officer = await w.officer();
    const plain = await w.member();
    await w.wantsAll(plain);
    await w.add(officer, 2, "Rush week schedule");
    expect(await w.lines(plain)).toEqual([]);
    expect(await w.queued("push")).toEqual([]);
    expect(await w.queued("notification-email")).toEqual([]);
  });

  for (const [added, told] of [
    [2, 15],
    [12, 30],
  ] as const) {
    it(`Confirm a file added ${added} minutes past a quarter hour is told at minute ${told}, after 5 quiet minutes and the next slot`, async () => {
      const w = await world();
      const officer = await w.officer();
      const plain = await w.member();
      await w.add(officer, added, "Rush week schedule");
      await w.deliver(added + 4);
      await w.deliver(told - 0.1);
      expect(await w.lines(plain)).toEqual([]);
      await w.deliver(told);
      expect(await w.lines(plain)).toHaveLength(1);
    });
  }

  it("Confirm one added file reads as before, with its link and email subject", async () => {
    const w = await world();
    const officer = await w.officer();
    const plain = await w.member();
    await w.wantsAll(plain);
    const file = await w.add(officer, 2, "Rush week schedule");
    expect(await w.lines(plain)).toEqual([]);
    await w.deliver(15);
    expect(await w.lines(plain)).toMatchObject([
      {
        text: `${officer.name} added Rush week schedule to shared files`,
        href: `/files?file=${file.slug}`,
      },
    ]);
    expect(await w.lines(officer)).toHaveLength(1);
    const emails = await w.queued("notification-email");
    expect(emails.map((e) => e.payload.subject)).toEqual([
      "Rush week schedule was added to shared files",
    ]);
    expect(await w.queued("push")).toHaveLength(1);
  });

  it("Confirm ten files added a minute or two apart make one notification, email and push for each member", async () => {
    const w = await world();
    const officer = await w.officer();
    const plain = await w.member();
    const other = await w.member();
    await w.wantsAll(plain);
    let minute = 5;
    for (let i = 1; i <= 10; i++) {
      await w.add(officer, minute, `File ${i}`);
      // A delivery while files are still arriving, across the slot at minute 15.
      await w.deliver(minute + 1);
      minute += 1.5;
    }
    await w.deliver(30);
    await w.deliver(45);
    for (const who of [officer, plain, other]) {
      expect(await w.texts(who)).toEqual([
        `${officer.name} added 10 files to shared files`,
      ]);
    }
    expect(await w.queued("notification-email")).toHaveLength(1);
    expect(await w.queued("push")).toHaveLength(1);
  });

  it("Confirm a later file within the hour updates an unread line, and gives a member who read it a new line about only the new files, with no second push or email", async () => {
    const w = await world();
    const officer = await w.officer();
    const unread = await w.member();
    const reader = await w.member();
    await w.wantsAll(unread);
    await w.wantsAll(reader);
    await w.add(officer, 2, "First");
    await w.deliver(15);
    const [before] = await w.lines(unread);
    await w.markRead(reader);

    await w.add(officer, 20, "Second");
    const third = await w.add(officer, 21, "Third");
    await w.deliver(30);
    await w.deliver(45);

    expect(await w.lines(unread)).toMatchObject([
      {
        id: before!.id,
        readAt: null,
        text: `${officer.name} added 3 files to shared files`,
      },
    ]);
    expect(await w.texts(reader)).toEqual([
      `${officer.name} added First to shared files`,
      `${officer.name} added 2 files to shared files`,
    ]);
    expect(await w.queued("notification-email")).toHaveLength(2);
    expect(await w.queued("push")).toHaveLength(2);

    // One new file alone is named.
    await w.markRead(reader);
    const fourth = await w.add(officer, 50, "Fourth");
    await w.deliver(60);
    expect((await w.lines(reader)).at(-1)).toMatchObject({
      text: `${officer.name} added Fourth to shared files`,
      href: `/files?file=${fourth.slug}`,
    });
    expect(await w.texts(unread)).toEqual([
      `${officer.name} added 4 files to shared files`,
    ]);
    expect(third.id).not.toBe(fourth.id);
    expect(await w.queued("notification-email")).toHaveLength(2);
    expect(await w.queued("push")).toHaveLength(2);
  });

  it("Confirm files added by two people are notified separately", async () => {
    const w = await world();
    const first = await w.officer();
    const second = await w.officer();
    const plain = await w.member();
    await w.wantsAll(plain);
    await w.add(first, 2, "Budget");
    await w.add(second, 3, "Roster");
    expect(await w.lines(plain)).toEqual([]);
    await w.deliver(15);
    expect((await w.texts(plain)).sort()).toEqual(
      [
        `${first.name} added Budget to shared files`,
        `${second.name} added Roster to shared files`,
      ].sort(),
    );
    expect(await w.queued("notification-email")).toHaveLength(2);
    expect(await w.queued("push")).toHaveLength(2);
  });

  it("Confirm a file added more than an hour after the first starts a new notification with its own push and email", async () => {
    const w = await world();
    const officer = await w.officer();
    const plain = await w.member();
    await w.wantsAll(plain);
    await w.add(officer, 2, "First");
    expect(await w.lines(plain)).toEqual([]);
    await w.deliver(15);
    await w.add(officer, 63, "Much later");
    await w.deliver(75);
    expect(await w.texts(plain)).toEqual([
      `${officer.name} added First to shared files`,
      `${officer.name} added Much later to shared files`,
    ]);
    expect(await w.queued("notification-email")).toHaveLength(2);
    expect(await w.queued("push")).toHaveLength(2);
  });
});

describe("What a new-files notification leaves out", () => {
  it("Confirm a file removed before the notification goes isn't counted", async () => {
    const w = await world();
    const officer = await w.officer();
    const plain = await w.member();
    const gone = await w.add(officer, 2, "Draft");
    await w.add(officer, 3, "Final");
    await w.remove(officer, gone.id);
    await w.deliver(15);
    expect(await w.texts(plain)).toEqual([
      `${officer.name} added Final to shared files`,
    ]);
  });

  it("Confirm nothing is sent when every added file is removed first", async () => {
    const w = await world();
    const officer = await w.officer();
    const plain = await w.member();
    await w.wantsAll(plain);
    const one = await w.add(officer, 2, "Draft");
    const two = await w.add(officer, 3, "Other draft");
    await w.remove(officer, one.id);
    await w.remove(officer, two.id);
    await w.deliver(15);
    await w.deliver(30);
    expect(await w.lines(plain)).toEqual([]);
    expect(await w.queued("notification-email")).toEqual([]);
    expect(await w.queued("push")).toEqual([]);
  });

  it("Confirm a file marked unavailable isn't counted", async () => {
    const w = await world();
    const officer = await w.officer();
    const plain = await w.member();
    const broken = await w.add(officer, 2, "Broken");
    await w.add(officer, 3, "Minutes");
    await w.add(officer, 4, "Agenda");
    await w.db
      .update(w.s.sharedFiles)
      .set({ unavailableAt: new Date(SLOT + 5 * MINUTE) })
      .where(w.eq(w.s.sharedFiles.id, broken.id));
    await w.deliver(15);
    expect(await w.texts(plain)).toEqual([
      `${officer.name} added 2 files to shared files`,
    ]);
  });

  it("Confirm members without the shared files feature, and removed members, are told nothing", async () => {
    const w = await world();
    const officer = await w.officer();
    const chosen = await w.member();
    const notChosen = await w.member();
    const removed = await w.member();
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "some" })
      .where(w.eq(w.s.featureSwitches.name, "shared-files"));
    for (const who of [officer, chosen, removed]) {
      await w.insert(w.s.featureSwitchAudience, {
        switchName: "shared-files",
        memberId: who.id,
      });
    }
    w.switches.clearSwitchCache();
    await w.add(officer, 2, "Rush week schedule");
    await w.db
      .update(w.s.members)
      .set({ removedAt: new Date(SLOT + 3 * MINUTE) })
      .where(w.eq(w.s.members.id, removed.id));
    await w.deliver(15);
    expect(await w.lines(chosen)).toHaveLength(1);
    expect(await w.lines(notChosen)).toEqual([]);
    expect(await w.lines(removed)).toEqual([]);
  });

  it("Confirm running the delivery or its job again sends nothing twice", async () => {
    const w = await world();
    const officer = await w.officer();
    const plain = await w.member();
    await w.wantsAll(plain);
    await w.add(officer, 2, "Minutes");
    await w.add(officer, 3, "Agenda");
    await w.deliver(15);
    const first = await w.lines(plain);
    expect(first).toHaveLength(1);
    // The queue repeating the job: its row is waiting again.
    await w.db.update(w.s.outbox).set({ doneAt: null });
    await w.deliver(16);
    await w.deliver(30);
    expect(await w.lines(plain)).toEqual(first);
    expect(await w.queued("notification-email")).toHaveLength(1);
    expect(await w.queued("push")).toHaveLength(1);
  });
});
