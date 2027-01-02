import { randomUUID } from "node:crypto";
import type { Browser, Locator, Page } from "@playwright/test";
import { and, eq } from "drizzle-orm";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import {
  calendars,
  eventCredits,
  events,
  eventSignUps,
  eventWaitlist,
  hiddenChapterCalendars,
  members,
  notifications,
} from "../../server/db/schema.ts";
import {
  cancelEventSignUp,
  createEvent,
  signUpForEvent,
} from "../../server/actions/events.ts";
import * as eventActions from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import {
  connect,
  makeMember as makeGoogleMember,
  setGoogle,
} from "./calendar-helpers";
import {
  clickUntil,
  closeFilter,
  main,
  makeCalendarEvent,
  open,
  openFilter,
  ownMonth,
} from "./events-calendar-helpers";
import { execMemberId } from "./events-helpers";
import { makeAccountType, makeMember } from "./roster-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";
import { answerDiscard, expectNoDialog } from "./discard-helpers";

// The waiting list, screens: joining the waiting list of a full event, being
// on it, moving in, a spot held for the member, and the organiser changing the
// list. Server rules (holds, waking hours, order, the switch) are in
// waiting-list.test.ts; the chapter setting and the choice it adds to the
// dialog are in waiting-list.alone.spec.ts; with the switch off,
// waiting-list.switches-off.spec.ts.
//
// SHARED STATE: every test makes its own event (a title with its own tag, 2
// spots) and its own members; the seeded executive board member is only the
// person who can edit them. The chapter setting "ask me first" stays off here:
// the tests that turn it on are in the .alone file.
//
// What the tests expect that the design gives no exact accessible name for:
// - the dialog (a sheet on phones) is a role "dialog" named "Join waiting list",
//   its confirming button is also named "Join waiting list";
// - "Add people" opens a role "dialog" named "Add people" with a combobox named
//   "Search members" whose options are the members' names, and a confirming
//   button named "Add 1 person" or "Add 2 people";
// - on each member row of the sign-up list the "…" button is named
//   "More for <first name> <last name>", its menu item "Remove from list…", and
//   the confirmation is a dialog titled "Remove <name> from the list?" with
//   the buttons "Remove from list" and "Cancel";
// - toasts are found by their words.

needsDatabase();

// The waiting-list actions don't exist yet, so they are read off the module
// instead of imported by name, which would stop the type check before the code
// is written.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const { joinWaitlist } = eventActions as any as {
  joinWaitlist: (
    db: ReturnType<typeof getDb>,
    actor: { memberId: string },
    input: { eventId: string; askFirst: boolean },
  ) => Promise<{ ok: boolean }>;
};

const tag = () => randomUUID().replace(/-/g, "").slice(0, 8);

/** Moves when the event's sign-ups open: a day from now, or already past. */
async function setSignUpsOpen(eventId: string, when: "later" | "already") {
  const day = 24 * 60 * 60_000;
  await getDb()
    .update(events)
    .set({
      signUpsOpenAt: new Date(Date.now() + (when === "later" ? day : -day)),
    })
    .where(eq(events.id, eventId));
}
/**
 * Narrows who can sign up to an account type made here, which nobody has, or
 * lifts it. The reader must not organise or chair the event, since those who do
 * can always sign up.
 */
async function setSignUpsFor(eventId: string, who: "nobody" | "everyone") {
  await getDb()
    .update(events)
    .set({
      whoCanSignUp:
        who === "everyone"
          ? null
          : {
              accountTypeIds: [(await makeAccountType(`Only ${tag()}`)).id],
              groupIds: [],
              positionIds: [],
            },
    })
    .where(eq(events.id, eventId));
}
const PASSED_OVER =
  "It's for some members only now. You keep your place on the waiting list in case that changes.";
const MAIN = (page: Page) => page.getByRole("main");
const visible = (l: Locator) => l.filter({ visible: true }).first();
const dialog = (page: Page, name: string | RegExp) =>
  page.getByRole("dialog", { name });

/** A 2030 event with 2 spots and nobody signed up, made by the executive board member. */
async function makeLimitedEvent(limit = 2) {
  const t = tag();
  const db = getDb();
  const actor = { memberId: await execMemberId() };
  const requirement = await createRequirement(db, actor, {
    name: `Service ${t}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const made = await createEvent(db, actor, {
    title: `Waiting ${t}`,
    starts: "2030-03-02T14:00",
    ends: "2030-03-02T16:00",
    attendanceLimit: limit,
    attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  return { id: made.data.id as string, title: `Waiting ${t}`, t };
}

async function people(t: string, count: number, prefix = "Wl") {
  return Promise.all(
    Array.from({ length: count }, (_, i) =>
      makeMember({ lastName: `${prefix}${t}${i}` }),
    ),
  );
}

async function signUpAll(eventId: string, memberIds: string[]) {
  for (const memberId of memberIds) {
    const r = await signUpForEvent(getDb(), { memberId }, { id: eventId });
    if (!r.ok) throw new Error(JSON.stringify(r));
  }
}

/** A full event: its spots taken by new members. Returns them. */
async function fullEvent(limit = 2) {
  const ev = await makeLimitedEvent(limit);
  const holders = await people(ev.t, limit, "Holder");
  await signUpAll(
    ev.id,
    holders.map((h) => h.id),
  );
  return { ...ev, holders };
}

/** Puts members on the waiting list through the real action, one after the other. */
async function waitList(eventId: string, memberIds: string[]) {
  for (const memberId of memberIds) {
    const r = await joinWaitlist(
      getDb(),
      { memberId },
      { eventId, askFirst: false },
    );
    if (!r.ok) throw new Error(JSON.stringify(r));
  }
}

async function asNewMember(browser: Browser, lastName: string) {
  const member = await makeMember({ lastName, signIn: true });
  const context = await browser.newContext();
  await signIn(context, member.email);
  return { member, context, page: await context.newPage() };
}

const waitingIds = async (eventId: string) =>
  (
    await getDb()
      .select({ memberId: eventWaitlist.memberId })
      .from(eventWaitlist)
      .where(eq(eventWaitlist.eventId, eventId))
      .orderBy(eventWaitlist.joinedAt)
  ).map((r) => r.memberId);

const activeIds = async (eventId: string) =>
  (
    await getDb()
      .select({
        memberId: eventSignUps.memberId,
        cancelledAt: eventSignUps.cancelledAt,
      })
      .from(eventSignUps)
      .where(eq(eventSignUps.eventId, eventId))
  )
    .filter((r) => r.cancelledAt === null)
    .map((r) => r.memberId);

test("Confirm a member of a full event sees how many are waiting, joins the waiting list from a dialog that gives their place and no choice, then sees their place with a way to leave", async ({
  browser,
}, testInfo) => {
  const ev = await fullEvent(2);
  const [early] = await people(ev.t, 1, "Early");
  await waitList(ev.id, [early!.id]);
  const me = await asNewMember(browser, `Joiner${ev.t}`);
  try {
    const page = me.page;
    await page.goto(`/events/${ev.id}`);
    await expect(
      visible(page.getByText("2 of 2 signed up · 1 waiting")),
    ).toBeVisible();
    await expect(
      control(page, "Sign up").filter({ visible: true }),
    ).toHaveCount(0);
    await shot(page, testInfo, "full-event-join-waiting-list");

    await click(visible(control(page, "Join waiting list")));
    const d = dialog(page, "Join waiting list");
    await expect(d).toBeVisible();
    await expect(d.getByText("You'd be 2nd in line.")).toBeVisible();
    await expect(
      d.getByText(
        "When a spot opens, it's yours and you're notified. If you can't go, leave the waiting list.",
      ),
    ).toBeVisible();
    // The chapter hasn't let members choose, so there is nothing to choose.
    await expect(d.getByRole("radio")).toHaveCount(0);
    await expect(d.getByText("Ask me first")).toHaveCount(0);
    await shot(page, testInfo, "join-waiting-list-dialog");

    await click(d.getByRole("button", { name: "Join waiting list" }));
    await expect(page.getByText("You're 2nd in line.").first()).toBeVisible();
    await expect(d).toHaveCount(0);
    await expect(
      visible(page.getByText(/^You're 2nd (in line|on the waiting list)$/)),
    ).toBeVisible();
    await expect(visible(control(page, "Leave waiting list"))).toBeVisible();
    await expect(
      visible(page.getByText("You get the next spot automatically.")),
    ).toBeVisible();
    expect(await waitingIds(ev.id)).toEqual([early!.id, me.member.id]);
    await shot(page, testInfo, "on-the-waiting-list");

    // Who can sign up is narrowed while they wait: they keep their place, and
    // aren't counted out in line.
    await setSignUpsFor(ev.id, "nobody");
    await page.reload();
    await expect(
      visible(page.getByText("You can't sign up for this event")),
    ).toBeVisible();
    await expect(visible(page.getByText(PASSED_OVER))).toBeVisible();
    await expect(visible(control(page, "Leave waiting list"))).toBeVisible();
    await expect(
      page.getByText(/You're \d+\w\w (in line|on the waiting list)/),
    ).toHaveCount(0);
    for (const name of ["Sign up", "Join waiting list"]) {
      await expect(control(page, name).filter({ visible: true })).toHaveCount(
        0,
      );
    }
    await shot(page, testInfo, "passed-over");

    await click(visible(control(page, "Leave waiting list")));
    // Off the list, there's no place to tell them about.
    await expect(
      visible(page.getByText("It's for some members only.", { exact: true })),
    ).toBeVisible();
    await expect(page.getByText(PASSED_OVER)).toHaveCount(0);
    expect(await waitingIds(ev.id)).toEqual([early!.id]);

    await setSignUpsFor(ev.id, "everyone");
    await page.reload();
    await expect(visible(control(page, "Join waiting list"))).toBeVisible();
    expect(await waitingIds(ev.id)).toEqual([early!.id]);
  } finally {
    await me.context.close();
  }
});

test("Confirm an event with spots left offers Sign up and no waiting list", async ({
  browser,
}) => {
  const ev = await makeLimitedEvent(3);
  const me = await asNewMember(browser, `Roomy${ev.t}`);
  try {
    await me.page.goto(`/events/${ev.id}`);
    await expect(visible(control(me.page, "Sign up"))).toBeVisible();
    await expect(
      control(me.page, "Join waiting list").filter({ visible: true }),
    ).toHaveCount(0);
  } finally {
    await me.context.close();
  }
});

test("Confirm a member waiting for an event with room can sign up from its page, which takes them off the waiting list", async ({
  browser,
}, testInfo) => {
  const ev = await makeLimitedEvent(2);
  const me = await asNewMember(browser, `Passed${ev.t}`);
  try {
    // No action leaves someone waiting while there is room.
    await getDb()
      .insert(eventWaitlist)
      .values({ eventId: ev.id, memberId: me.member.id });
    const page = me.page;
    const room = "There's room now, so you can sign up.";

    // Before sign-ups open they keep their place and can't sign up, room or
    // not.
    await setSignUpsOpen(ev.id, "later");
    await page.goto(`/events/${ev.id}`);
    await expect(
      visible(page.getByText(/^You're 1st (in line|on the waiting list)$/)),
    ).toBeVisible();
    await expect(
      visible(
        page.getByText(
          /Sign-ups open \w{3}, \w{3} \d{1,2} at \d{1,2}:\d\d\s[AP]M\. You get the next spot automatically\./,
        ),
      ),
    ).toBeVisible();
    await expect(visible(control(page, "Leave waiting list"))).toBeVisible();
    await expect(page.getByText(room)).toHaveCount(0);
    await expect(
      control(page, "Sign up").filter({ visible: true }),
    ).toHaveCount(0);

    await setSignUpsOpen(ev.id, "already");
    await page.goto(`/events/${ev.id}`);
    if (isPhone(page)) {
      await expect(
        visible(page.getByText(`You're 1st in line. ${room}`)),
      ).toBeVisible();
    } else {
      for (const words of ["You're 1st on the waiting list", room]) {
        await expect(
          visible(page.getByText(words, { exact: true })),
        ).toBeVisible();
      }
    }
    await expect(visible(control(page, "Sign up"))).toBeVisible();
    await expect(visible(control(page, "Leave waiting list"))).toBeVisible();
    if (isPhone(page)) {
      // The phone's bar holds the two buttons and no status.
      await expect(
        page
          .locator("[data-bottom-bar]")
          .getByText(/in line/)
          .filter({ visible: true }),
      ).toHaveCount(0);
    }
    await shot(page, testInfo, "waiting-with-room");

    await click(visible(control(page, "Sign up")));
    await expect(page.getByText("You're signed up").first()).toBeVisible();
    await expect(
      control(page, "Leave waiting list").filter({ visible: true }),
    ).toHaveCount(0);
    expect(await activeIds(ev.id)).toEqual([me.member.id]);
    expect(await waitingIds(ev.id)).toEqual([]);
  } finally {
    await me.context.close();
  }
});

test("Confirm a member waiting is moved in and told at once when a member cancels, and the event page then says they're signed up", async ({
  browser,
}, testInfo) => {
  const ev = await fullEvent(2);
  const me = await asNewMember(browser, `Next${ev.t}`);
  try {
    await waitList(ev.id, [me.member.id]);
    await me.page.goto(`/events/${ev.id}`);
    await expect(
      visible(me.page.getByText(/^You're 1st (in line|on the waiting list)$/)),
    ).toBeVisible();

    const r = await cancelEventSignUp(
      getDb(),
      { memberId: ev.holders[0]!.id },
      { id: ev.id },
    );
    expect(r.ok, JSON.stringify(r)).toBe(true);

    await me.page.reload();
    await expect(me.page.getByText("You're signed up").first()).toBeVisible();
    await expect(visible(me.page.getByText("2 of 2 signed up"))).toBeVisible();
    await expect(
      control(me.page, "Leave waiting list").filter({ visible: true }),
    ).toHaveCount(0);
    expect(await waitingIds(ev.id)).toEqual([]);
    const told = await getDb()
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.memberId, me.member.id),
          eq(notifications.kind, "sign-up-confirmed"),
        ),
      );
    expect(told).toHaveLength(1);
    await shot(me.page, testInfo, "moved-in");
  } finally {
    await me.context.close();
  }
});

/** A spot held for the member, as the server leaves it after a spot opens for them. */
async function holdSpot(eventId: string, memberId: string) {
  await getDb()
    .insert(eventWaitlist)
    .values({
      eventId,
      memberId,
      askFirst: true,
      offeredAt: new Date("2030-02-28T12:00:00Z"),
      holdUntil: new Date("2030-03-01T12:00:00Z"),
    });
}

test("Confirm a member with a spot held for them is told so with the date they must answer by and can accept it before sign-ups open, then is told who to tell if they can't come", async ({
  browser,
}, testInfo) => {
  const ev = await makeLimitedEvent(2);
  const [other] = await people(ev.t, 1, "Other");
  await signUpAll(ev.id, [other!.id]);
  const me = await asNewMember(browser, `Held${ev.t}`);
  const [organiser] = await people(ev.t, 1, "Organiser");
  await getDb()
    .update(events)
    .set({ organiserMemberId: organiser!.id })
    .where(eq(events.id, ev.id));
  try {
    await holdSpot(ev.id, me.member.id);
    const page = me.page;
    await page.goto(`/events/${ev.id}`);
    const expectHeld = async () => {
      if (isPhone(page)) {
        await expect(page.getByText("A spot opened for you.")).toBeVisible();
      }
      await expect(
        visible(
          page.getByText(
            /Accept by .*Mar 1.*, or it goes to the next person\./,
          ),
        ),
      ).toBeVisible();
      await expect(
        visible(page.getByText(/Held for you until .*Mar 1/)),
      ).toBeVisible();
      await expect(visible(control(page, "Accept spot"))).toBeVisible();
      await expect(visible(control(page, "Decline"))).toBeVisible();
    };
    await expectHeld();

    // A held spot runs out whether or not sign-ups are open, so it looks the
    // same before they are, and can be taken.
    // Nor does narrowing who can sign up take it from them.
    await setSignUpsOpen(ev.id, "later");
    await setSignUpsFor(ev.id, "nobody");
    await page.reload();
    await expectHeld();
    await expect(page.getByText(/some members only/)).toHaveCount(0);
    await expect(page.getByText(/Sign-ups (aren't )?open/)).toHaveCount(0);
    await shot(page, testInfo, "spot-held");

    await click(visible(control(page, "Accept spot")));
    await expect(page.getByText("You're signed up").first()).toBeVisible();
    await expect(
      control(page, "Accept spot").filter({ visible: true }),
    ).toHaveCount(0);
    expect((await activeIds(ev.id)).sort()).toEqual(
      [other!.id, me.member.id].sort(),
    );
    expect(await waitingIds(ev.id)).toEqual([]);
    await expect(
      visible(
        page.getByText(
          `Sign-ups aren't open yet. If you can't come, tell Pat ${organiser!.lastName}.`,
        ),
      ),
    ).toBeVisible();
    for (const name of ["Cancel sign-up", "Edit note", "Sign up"]) {
      await expect(control(page, name).filter({ visible: true })).toHaveCount(
        0,
      );
    }
    await shot(page, testInfo, "spot-accepted");
  } finally {
    await me.context.close();
  }
});

test("Confirm declining a held spot takes the member off the waiting list and gives the spot to the next member waiting", async ({
  browser,
}) => {
  const ev = await makeLimitedEvent(1);
  const me = await asNewMember(browser, `Decl${ev.t}`);
  const [behind] = await people(ev.t, 1, "Behind");
  try {
    await holdSpot(ev.id, me.member.id);
    await getDb()
      .insert(eventWaitlist)
      .values({
        eventId: ev.id,
        memberId: behind!.id,
        joinedAt: new Date(Date.now() + 60_000),
      });
    await me.page.goto(`/events/${ev.id}`);
    await click(visible(control(me.page, "Decline")));
    await expect(visible(control(me.page, "Join waiting list"))).toBeVisible();
    await expect(
      control(me.page, "Accept spot").filter({ visible: true }),
    ).toHaveCount(0);
    expect(await waitingIds(ev.id)).not.toContain(me.member.id);
    expect(await activeIds(ev.id)).toEqual([behind!.id]);
  } finally {
    await me.context.close();
  }
});

test("Confirm the organiser adds two members to a full event past its limit with a warning that nobody is moved in, takes one off the list, and the members are told", async ({
  context,
  page,
}, testInfo) => {
  const ev = await fullEvent(2);
  const [waiter] = await people(ev.t, 1, "Waits");
  await waitList(ev.id, [waiter!.id]);
  const [a, b] = await people(ev.t, 2, "Added");
  await signIn(context, SEEDED.exec);
  await page.goto(`/events/${ev.id}`);

  const d = dialog(page, "Add people");

  // Someone chosen and not yet added: Escape asks before letting them go.
  const search = d.getByRole("combobox", { name: "Search members" });
  const chosen = d.getByRole("button", { name: /^Remove / });
  await click(visible(control(page, "Add people")));
  await search.fill(a!.lastName);
  await click(d.getByRole("option", { name: new RegExp(a!.lastName) }));
  // The first Escape is for the results.
  await page.keyboard.press("Escape");
  await expect(d.getByRole("option")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Keep editing");
  await expect(search).toBeFocused();
  await expect(chosen).toHaveCount(1);
  // Focus coming back to the field doesn't open the results again.
  await page.keyboard.press("Escape");
  await answerDiscard(page, "Discard");
  await expectNoDialog(page);

  await click(visible(control(page, "Add people")));
  await expect(d).toBeVisible();
  await expect(chosen).toHaveCount(0);
  for (const m of [a!, b!]) {
    await d.getByRole("combobox", { name: "Search members" }).fill(m.lastName);
    await click(d.getByRole("option", { name: new RegExp(m.lastName) }));
  }
  await expect(
    d.getByText(
      "This puts the event over its limit: 4 of 2 spots. Nobody on the waiting list is moved.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "add-people-over-limit");
  await click(d.getByRole("button", { name: "Add 2 people" }));
  await expect(
    page.getByText("Added 2 people. They were told.").first(),
  ).toBeVisible();
  expect((await activeIds(ev.id)).sort()).toEqual(
    [...ev.holders.map((h) => h.id), a!.id, b!.id].sort(),
  );
  expect(await waitingIds(ev.id)).toEqual([waiter!.id]);
  await expect(visible(page.getByText("4 of 2 signed up"))).toBeVisible();

  const name = `Pat ${a!.lastName}`;
  await click(visible(page.getByRole("button", { name: `More for ${name}` })));
  await click(page.getByRole("menuitem", { name: "Remove from list…" }));
  const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await expect(
    confirm.getByText(`Remove ${name} from the list?`),
  ).toBeVisible();
  await expect(
    confirm.getByText(
      "They're told. Their spot goes to the next person on the waiting list.",
    ),
  ).toBeVisible();
  await click(confirm.getByRole("button", { name: "Remove from list" }));
  await expect(
    page.getByText(`${name} is off the list.`).first(),
  ).toBeVisible();
  expect(await activeIds(ev.id)).not.toContain(a!.id);
  // Still over its limit (3 of 2), so nobody was moved in.
  expect(await waitingIds(ev.id)).toEqual([waiter!.id]);
  await shot(page, testInfo, "taken-off-the-list");
});

test("Confirm a member without edit access to the event sees no Add people and no menu to take anyone off the list", async ({
  browser,
}) => {
  const ev = await fullEvent(2);
  const me = await asNewMember(browser, `Plain${ev.t}`);
  try {
    await me.page.goto(`/events/${ev.id}`);
    await expect(
      MAIN(me.page).getByRole("button", { name: "Add people" }),
    ).toHaveCount(0);
    await expect(
      me.page.getByRole("button", { name: /^More for / }),
    ).toHaveCount(0);
  } finally {
    await me.context.close();
  }
});

test("Confirm two members cancelling the last two spots at the same moment on the real database move exactly two of three waiting members in, never past the limit", async () => {
  for (let round = 0; round < 4; round++) {
    const ev = await fullEvent(2);
    const waiters = await people(`${ev.t}r${round}`, 3, "Race");
    await waitList(
      ev.id,
      waiters.map((w) => w.id),
    );
    const results = await Promise.all(
      ev.holders.map((h) =>
        cancelEventSignUp(getDb(), { memberId: h.id }, { id: ev.id }),
      ),
    );
    for (const r of results) expect(r.ok, JSON.stringify(results)).toBe(true);
    const inside = await activeIds(ev.id);
    expect(inside, `round ${round}`).toHaveLength(2);
    expect(inside.sort()).toEqual([waiters[0]!.id, waiters[1]!.id].sort());
    expect(await waitingIds(ev.id)).toEqual([waiters[2]!.id]);
  }
});

test("Confirm a waiting-list place and a held spot show once, labelled, in Home's My upcoming events and on Events among the member's sign-ups, never as fitting", async ({
  context,
  page,
}, testInfo) => {
  test.slow();
  const db = getDb();
  const g = await makeGoogleMember();
  const [me] = await db
    .select({ id: members.id })
    .from(members)
    .where(eq(members.email, g.email));
  await setGoogle(g.address, [{ id: g.address, name: "Personal", events: [] }]);
  await connect(g.userId, g.address);

  const waiting = await makeLimitedEvent(1);
  const held = await makeLimitedEvent(1);
  const free = await makeLimitedEvent(5);
  const title = (e: { t: string }) => `Waiting ${e.t}`;
  const filler = await makeMember({ lastName: `Filler${waiting.t}` });
  await db
    .insert(eventSignUps)
    .values({ eventId: waiting.id, memberId: filler.id });
  await db.insert(eventWaitlist).values([
    { eventId: waiting.id, memberId: me!.id },
    {
      eventId: held.id,
      memberId: me!.id,
      offeredAt: new Date(),
      holdUntil: new Date(Date.now() + 2 * 60 * 60_000),
    },
  ]);
  const places = [
    [waiting, "Waiting list"],
    [held, "Spot held"],
  ] as const;

  /** The one row for each of the two, with its label and never "Signed up". */
  const labelled = async (scope: Locator, where: string) => {
    for (const [ev, label] of places) {
      const row = scope.getByRole("listitem").filter({ hasText: title(ev) });
      await expect(row, where).toHaveCount(1);
      await expect(row, where).toContainText(label);
      await expect(row, where).not.toContainText(/signed up/i);
    }
  };
  /** A held spot's row says when it must be taken by; a place in line doesn't. */
  const acceptBy = async (scope: Locator, where: string) => {
    const row = (ev: { t: string }) =>
      scope.getByRole("listitem").filter({ hasText: title(ev) });
    await expect(row(held), where).toContainText(
      /Accept by \d{1,2}:\d\d\s[AP]M \w{3}, \w{3} \d{1,2}/,
    );
    await expect(row(waiting), where).not.toContainText("Accept by");
  };
  const block = (name: string) =>
    MAIN(page)
      .locator("section")
      .filter({ has: page.getByRole("heading", { name, exact: true }) })
      .last();
  const home = async (where: string) => {
    await page.goto("/");
    await labelled(block("My upcoming events"), where);
    await acceptBy(block("My upcoming events"), where);
    const canSignUp = block("Events you can sign up for");
    for (const [ev] of places) {
      await expect(canSignUp.getByText(title(ev)), where).toHaveCount(0);
    }
  };
  /** The "Your sign-ups" counter, and on large screens its box. */
  const summary = async () => {
    if (isPhone(page)) {
      const panel = await openFilter(page);
      await expect(
        panel.getByRole("menuitemradio", { name: /^Your sign-ups\s*2/ }),
      ).toBeVisible();
      await closeFilter(page);
    } else {
      // The right-hand box only has room in a wide window.
      await page.setViewportSize({ width: 1700, height: 900 });
      const box = page
        .getByRole("complementary")
        .getByRole("region", { name: "Your sign-ups, 2" });
      await labelled(box, "box");
      await acceptBy(box, "box");
    }
  };
  const chosen = async (where: string) => {
    await page.goto("/events?view=list&date=2030-03-01&show=signed-up");
    await labelled(main(page), where);
    // Phones have no box: the list they choose is Your sign-ups.
    if (isPhone(page)) await acceptBy(main(page), where);
    await expect(main(page).getByText(title(free))).toHaveCount(0);
  };

  await signIn(context, g.email);
  await home("Home");
  await shot(page, testInfo, "home-waiting-and-held");
  await open(page, "list", "2030-03-01");
  await labelled(main(page), "List");
  await summary();
  await shot(page, testInfo, "events-waiting-and-held");
  await chosen("Show Your sign-ups");

  // Fits your free time needs members' calendars read.
  if (switchOn("calendar-reading")) {
    if (!isPhone(page))
      await page.setViewportSize({ width: 1700, height: 900 });
    await page.goto("/events?view=list&date=2030-03-01&show=fits");
    await expect(main(page).getByText(title(free))).toBeVisible();
    for (const [ev] of places) {
      await expect(main(page).getByText(title(ev))).toHaveCount(0);
      if (!isPhone(page)) {
        await expect(
          page
            .getByRole("complementary")
            .filter({
              has: page.getByRole("heading", { name: /^Fits your free time/ }),
            })
            .getByRole("region", { name: /^Fits your free time/ })
            .getByText(title(ev)),
        ).toHaveCount(0);
      }
    }
  }

  // Hiding their calendars takes none of this away.
  for (const [ev] of places) {
    const [calendar] = await db
      .select({ id: calendars.id })
      .from(calendars)
      .innerJoin(
        eventCredits,
        eq(eventCredits.requirementId, calendars.requirementId),
      )
      .where(eq(eventCredits.eventId, ev.id));
    await db
      .insert(hiddenChapterCalendars)
      .values({ memberId: me!.id, calendarId: calendar!.id });
  }
  await home("Home, calendars hidden");
  await chosen("Show Your sign-ups, calendars hidden");
  await summary();
});

// ---- the event popover on Events ----------------------------------------------

/**
 * A member on the waiting list of an event with one spot, with its popover open
 * in Month. "held" holds the spot for them for two more hours; "room" leaves the
 * spot free with them still in line; "behind" gives someone else the spot and
 * puts another member ahead of them in line.
 */
async function openPopover(
  browser: Browser,
  state: "held" | "behind" | "room",
) {
  const db = getDb();
  const month = ownMonth();
  const ev = await makeCalendarEvent({
    starts: `${month}-27T14:00`,
    ends: `${month}-27T16:00`,
    attendanceLimit: 1,
  });
  const me = await makeMember({ lastName: `Popover${tag()}`, signIn: true });
  if (state === "room") {
    // No action leaves someone waiting while there is room.
    await db.insert(eventWaitlist).values({ eventId: ev.id, memberId: me.id });
  } else if (state === "held") {
    await db.insert(eventWaitlist).values({
      eventId: ev.id,
      memberId: me.id,
      offeredAt: new Date(),
      holdUntil: new Date(Date.now() + 2 * 60 * 60_000),
    });
  } else {
    const holder = await makeMember({ lastName: `Holder${tag()}` });
    const ahead = await makeMember({ lastName: `Ahead${tag()}` });
    await db
      .insert(eventSignUps)
      .values({ eventId: ev.id, memberId: holder.id });
    await db.insert(eventWaitlist).values([
      {
        eventId: ev.id,
        memberId: ahead.id,
        joinedAt: new Date(Date.now() - 60_000),
      },
      { eventId: ev.id, memberId: me.id },
    ]);
  }
  const context = await browser.newContext();
  await signIn(context, me.email);
  const page = await context.newPage();
  await open(page, "month", `${month}-01`);
  const name = new RegExp(ev.title);
  const entry = main(page).getByRole("button", { name }).first();
  const popover = page.getByRole("dialog", { name });
  await clickUntil(entry, () => expect(popover).toBeVisible());

  const mine = async () => ({
    signedUp: (
      await db
        .select()
        .from(eventSignUps)
        .where(
          and(
            eq(eventSignUps.eventId, ev.id),
            eq(eventSignUps.memberId, me.id),
          ),
        )
    ).filter((s) => !s.cancelledAt).length,
    waiting: (
      await db
        .select()
        .from(eventWaitlist)
        .where(
          and(
            eq(eventWaitlist.eventId, ev.id),
            eq(eventWaitlist.memberId, me.id),
          ),
        )
    ).length,
  });
  const button = (label: string) =>
    popover.getByRole("button", { name: label, exact: true });
  const toast = (text: string) =>
    page.getByRole("region", { name: /^Notifications/ }).getByText(text);
  /** "Open event", then the one action, and neither of the sign-up buttons. */
  const offers = async (action: string) => {
    await expect(
      popover.getByRole("link", { name: "Open event" }),
    ).toBeVisible();
    await expect(button(action)).toBeVisible();
    await expect(button("Sign up")).toHaveCount(0);
    await expect(button("Cancel sign-up")).toHaveCount(0);
  };
  return { ev, me, context, page, entry, popover, mine, button, toast, offers };
}

const skipPhones = () =>
  test.skip(
    test.info().project.name.startsWith("phone"),
    "Phones open the event page instead of a popover.",
  );

test("Confirm the popover for a held spot says until when and offers Accept spot, which signs the member up", async ({
  browser,
}, testInfo) => {
  skipPhones();
  const s = await openPopover(browser, "held");
  try {
    await expect(
      s.popover.getByText(/^A spot is held for you until .+\.$/),
    ).toBeVisible();
    await s.offers("Accept spot");
    await shot(s.page, testInfo, "popover-held-spot");

    await click(s.button("Accept spot"));
    await expect(s.toast("You're signed up.")).toBeVisible();
    await expect.poll(s.mine).toEqual({ signedUp: 1, waiting: 0 });
    await expect(s.entry).toHaveAccessibleName(/signed up/);
  } finally {
    await s.context.close();
  }
});

test("Confirm the popover for a waiting-list place says which place and offers Leave waiting list, which signs the member up for nothing", async ({
  browser,
}, testInfo) => {
  skipPhones();
  const s = await openPopover(browser, "behind");
  try {
    await expect(
      s.popover.getByText("You're 2nd on the waiting list.", { exact: true }),
    ).toBeVisible();
    await s.offers("Leave waiting list");
    await shot(s.page, testInfo, "popover-waiting");

    await setSignUpsFor(s.ev.id, "nobody");
    await s.page.reload();
    await clickUntil(s.entry, () => expect(s.popover).toBeVisible());
    await expect(
      s.popover.getByText(PASSED_OVER, { exact: true }),
    ).toBeVisible();
    await expect(
      s.popover.getByText(/You're \d+\w\w |You can't sign up|spots taken/),
    ).toHaveCount(0);
    await s.offers("Leave waiting list");
    await shot(s.page, testInfo, "popover-passed-over");

    await click(s.button("Leave waiting list"));
    await expect.poll(s.mine).toEqual({ signedUp: 0, waiting: 0 });
    await expect(s.button("Leave waiting list")).toHaveCount(0);
    await expect(s.entry).not.toHaveAccessibleName(/signed up/);
  } finally {
    await s.context.close();
  }
});

test("Confirm the popover for someone in line says there's room and offers Sign up, which takes them off the waiting list", async ({
  browser,
}, testInfo) => {
  skipPhones();
  const s = await openPopover(browser, "room");
  const reopen = async () => {
    await s.page.reload();
    await clickUntil(s.entry, () => expect(s.popover).toBeVisible());
  };
  try {
    // Before sign-ups open they keep their place and can't sign up, room or
    // not.
    await setSignUpsOpen(s.ev.id, "later");
    await reopen();
    await expect(
      s.popover.getByText(
        /^You're 1st on the waiting list\. Sign-ups open \w{3}, \w{3} \d{1,2}, \d{1,2}:\d\d\s[AP]M\.$/,
      ),
    ).toBeVisible();
    await expect(s.button("Leave waiting list")).toBeVisible();
    await expect(s.popover.getByText(/There's room now/)).toHaveCount(0);
    await expect(s.button("Sign up")).toHaveCount(0);

    await setSignUpsOpen(s.ev.id, "already");
    await reopen();
    await expect(
      s.popover.getByText(
        "You're 1st on the waiting list. There's room now, so you can sign up.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      s.popover.getByRole("link", { name: "Open event" }),
    ).toBeVisible();
    await expect(s.button("Sign up")).toBeVisible();
    await expect(s.button("Leave waiting list")).toHaveCount(0);
    await shot(s.page, testInfo, "popover-waiting-with-room");

    await click(s.button("Sign up"));
    await expect.poll(s.mine).toEqual({ signedUp: 1, waiting: 0 });
    await expect(
      s.popover.getByText("You're signed up.", { exact: true }),
    ).toBeVisible();
  } finally {
    await s.context.close();
  }
});

test("Confirm Accept spot on a popover whose hold has since run out says the spot isn't held anymore and signs nobody up", async ({
  browser,
}, testInfo) => {
  skipPhones();
  const s = await openPopover(browser, "held");
  try {
    await expect(s.button("Accept spot")).toBeVisible();
    await getDb()
      .update(eventWaitlist)
      .set({ holdUntil: new Date(Date.now() - 60_000) })
      .where(eq(eventWaitlist.eventId, s.ev.id));
    await click(s.button("Accept spot"));
    await expect(
      s.page.getByText(
        "This spot isn't held for you anymore. Reload the page to see where you stand.",
      ),
    ).toBeVisible();
    expect((await s.mine()).signedUp).toBe(0);
    // The popover catches up with what HQ now knows.
    await expect(s.popover.getByText(/^A spot is held for you/)).toHaveCount(0);
    await expect(s.button("Accept spot")).toHaveCount(0);
    await shot(s.page, testInfo, "popover-hold-ran-out");
  } finally {
    await s.context.close();
  }
});

const ALREADY_IN =
  "You're signed up now, because a spot opened. Cancel your sign-up if you can't come.";

/** What happens when a spot opens: the member is signed up and off the list. */
async function moveIn(eventId: string, holderId: string, memberId: string) {
  const db = getDb();
  await db
    .update(eventSignUps)
    .set({ cancelledAt: new Date() })
    .where(
      and(
        eq(eventSignUps.eventId, eventId),
        eq(eventSignUps.memberId, holderId),
      ),
    );
  await db.insert(eventSignUps).values({ eventId, memberId });
  await db
    .delete(eventWaitlist)
    .where(
      and(
        eq(eventWaitlist.eventId, eventId),
        eq(eventWaitlist.memberId, memberId),
      ),
    );
}

test("Confirm Leave waiting list on a popover for a member since moved in says they have a spot, keeps them signed up and shows it", async ({
  browser,
}, testInfo) => {
  skipPhones();
  const s = await openPopover(browser, "behind");
  try {
    await expect(s.button("Leave waiting list")).toBeVisible();
    const [holder] = await activeIds(s.ev.id);
    await moveIn(s.ev.id, holder!, s.me.id);

    await click(s.button("Leave waiting list"));
    await expect(s.toast(ALREADY_IN)).toBeVisible();
    expect(await s.mine()).toEqual({ signedUp: 1, waiting: 0 });
    await expect(
      s.popover.getByText("You're signed up.", { exact: true }),
    ).toBeVisible();
    await expect(s.button("Cancel sign-up")).toBeVisible();
    await expect(s.button("Leave waiting list")).toHaveCount(0);
    await shot(s.page, testInfo, "popover-moved-in");
  } finally {
    await s.context.close();
  }
});

test("Confirm Leave waiting list on an event page loaded before the member was moved in says they have a spot and shows them signed up", async ({
  browser,
}, testInfo) => {
  const ev = await fullEvent(1);
  const me = await asNewMember(browser, `Movedin${ev.t}`);
  try {
    await waitList(ev.id, [me.member.id]);
    const page = me.page;
    await page.goto(`/events/${ev.id}`);
    const leave = control(page, "Leave waiting list").filter({ visible: true });
    await expect(leave.first()).toBeVisible();
    await moveIn(ev.id, ev.holders[0]!.id, me.member.id);

    await click(leave.first());
    await expect(
      page
        .getByRole("region", { name: /^Notifications/ })
        .getByText(ALREADY_IN),
    ).toBeVisible();
    await expect(page.getByText("You're signed up").first()).toBeVisible();
    await expect(leave).toHaveCount(0);
    expect(await activeIds(ev.id)).toEqual([me.member.id]);
    await shot(page, testInfo, "event-page-moved-in");
  } finally {
    await me.context.close();
  }
});

/**
 * The month calendar with the popover open for a full event that the member
 * isn't signed up or waiting for, with this many others waiting.
 */
async function openFullPopover(browser: Browser, others: number) {
  const month = ownMonth();
  const ev = await makeCalendarEvent({
    starts: `${month}-27T14:00`,
    ends: `${month}-27T16:00`,
    attendanceLimit: 1,
  });
  const t = tag();
  await signUpAll(
    ev.id,
    (await people(t, 1, "Holder")).map((p) => p.id),
  );
  await waitList(
    ev.id,
    (await people(t, others, "Ahead")).map((p) => p.id),
  );
  const me = await asNewMember(browser, `Newcomer${t}`);
  const page = me.page;
  await open(page, "month", `${month}-01`);
  const name = new RegExp(ev.title);
  const entry = main(page).getByRole("button", { name }).first();
  const popover = page.getByRole("dialog", { name });
  await clickUntil(entry, () => expect(popover).toBeVisible());
  return { ...me, ev, entry, popover };
}

test("Confirm the popover for a full event offers Join waiting list, which opens the event's own dialog and joins from there, while Cancel saves nothing", async ({
  browser,
}, testInfo) => {
  skipPhones();
  const s = await openFullPopover(browser, 2);
  try {
    const { page, popover, entry } = s;
    const join = popover.getByRole("button", {
      name: "Join waiting list",
      exact: true,
    });
    await expect(
      popover.getByText("Full. 2 people are waiting.", { exact: true }),
    ).toBeVisible();
    await expect(
      popover.getByRole("link", { name: "Open event" }),
    ).toBeVisible();
    await expect(join).toBeVisible();
    await expect(
      popover.getByRole("button", { name: "Sign up", exact: true }),
    ).toHaveCount(0);
    await shot(page, testInfo, "popover-full-event");

    const d = dialog(page, "Join waiting list");
    await click(join);
    await expect(d.getByText("You'd be 3rd in line.")).toBeVisible();
    await click(d.getByRole("button", { name: "Cancel" }));
    await expect(d).toHaveCount(0);
    expect(await waitingIds(s.ev.id)).not.toContain(s.member.id);

    if (!(await popover.isVisible())) {
      await clickUntil(entry, () => expect(popover).toBeVisible());
    }
    await click(join);
    await click(d.getByRole("button", { name: "Join waiting list" }));
    await expect(
      page
        .getByRole("region", { name: /^Notifications/ })
        .getByText("You're 3rd in line."),
    ).toBeVisible();
    await expect(d).toHaveCount(0);
    expect((await waitingIds(s.ev.id)).at(-1)).toBe(s.member.id);

    if (!(await popover.isVisible())) {
      await clickUntil(entry, () => expect(popover).toBeVisible());
    }
    await expect(
      popover.getByText("You're 3rd on the waiting list.", { exact: true }),
    ).toBeVisible();
    await expect(
      popover.getByRole("button", { name: "Leave waiting list" }),
    ).toBeVisible();
    await expect(join).toHaveCount(0);
    await shot(page, testInfo, "popover-joined-waiting-list");
  } finally {
    await s.context.close();
  }
});

test("Confirm the popover for a full event with one person waiting says 1 person is waiting", async ({
  browser,
}) => {
  skipPhones();
  const s = await openFullPopover(browser, 1);
  try {
    await expect(
      s.popover.getByText("Full. 1 person is waiting.", { exact: true }),
    ).toBeVisible();
    await expect(
      s.popover.getByRole("button", { name: "Join waiting list" }),
    ).toBeVisible();
  } finally {
    await s.context.close();
  }
});

const HAS_ROOM = "This event has room. Sign up instead.";

/** The spot's holder leaves it, with nobody waiting to take it. */
async function freeSpot(eventId: string) {
  await getDb()
    .update(eventSignUps)
    .set({ cancelledAt: new Date() })
    .where(eq(eventSignUps.eventId, eventId));
}

test("Confirm joining from a popover after a spot freed up says the event has room, closes the dialog and offers Sign up", async ({
  browser,
}, testInfo) => {
  skipPhones();
  const s = await openFullPopover(browser, 0);
  try {
    const { page, popover, entry } = s;
    const d = dialog(page, "Join waiting list");
    await click(popover.getByRole("button", { name: "Join waiting list" }));
    await expect(d.getByText("You'd be 1st in line.")).toBeVisible();
    await freeSpot(s.ev.id);

    await click(d.getByRole("button", { name: "Join waiting list" }));
    await expect(
      page.getByRole("region", { name: /^Notifications/ }).getByText(HAS_ROOM),
    ).toBeVisible();
    await expect(d).toHaveCount(0);
    if (!(await popover.isVisible())) {
      await clickUntil(entry, () => expect(popover).toBeVisible());
    }
    await expect(
      popover.getByRole("button", { name: "Sign up", exact: true }),
    ).toBeVisible();
    await expect(
      popover.getByRole("button", { name: "Join waiting list" }),
    ).toHaveCount(0);
    expect(await waitingIds(s.ev.id)).toEqual([]);
    await shot(page, testInfo, "popover-has-room");
  } finally {
    await s.context.close();
  }
});

test("Confirm joining from the event page after a spot freed up says the event has room, closes the dialog and offers Sign up", async ({
  browser,
}, testInfo) => {
  const ev = await fullEvent(1);
  const me = await asNewMember(browser, `Freed${ev.t}`);
  try {
    const page = me.page;
    await page.goto(`/events/${ev.id}`);
    const join = control(page, "Join waiting list").filter({ visible: true });
    const d = dialog(page, "Join waiting list");
    await click(join.first());
    await expect(d.getByText("You'd be 1st in line.")).toBeVisible();
    await freeSpot(ev.id);

    await click(d.getByRole("button", { name: "Join waiting list" }));
    await expect(
      page.getByRole("region", { name: /^Notifications/ }).getByText(HAS_ROOM),
    ).toBeVisible();
    await expect(d).toHaveCount(0);
    await expect(visible(control(page, "Sign up"))).toBeVisible();
    await expect(join).toHaveCount(0);
    expect(await waitingIds(ev.id)).toEqual([]);
    await shot(page, testInfo, "event-page-has-room");
  } finally {
    await me.context.close();
  }
});

// ---- keyboard focus in the popover -----------------------------------------------

/** Presses a popover button from the keyboard alone. */
async function pressEnter(button: Locator) {
  await expect(button).toBeEnabled();
  await button.focus();
  await button.page().keyboard.press("Enter");
}

/**
 * Focus is on this control of the popover, not the page body, and one more key
 * press keeps both the focus and the popover where they are.
 */
async function focusHeld(
  popover: Locator,
  control: Locator,
  key: "Tab" | "Shift+Tab" = "Shift+Tab",
) {
  await expect(control).toBeFocused();
  await control.page().keyboard.press(key);
  await expect(popover.locator(":focus")).toHaveCount(1);
  await expect(popover).toBeVisible();
}

/**
 * The month calendar with the popover open for an event with room, the member
 * signed up for it or not.
 */
async function openRoomPopover(browser: Browser, signedUp: boolean) {
  const month = ownMonth();
  const ev = await makeCalendarEvent({
    starts: `${month}-27T14:00`,
    ends: `${month}-27T16:00`,
    attendanceLimit: 5,
  });
  const me = await asNewMember(browser, `Focus${tag()}`);
  if (signedUp) await signUpAll(ev.id, [me.member.id]);
  const page = me.page;
  await open(page, "month", `${month}-01`);
  const name = new RegExp(ev.title);
  const entry = main(page).getByRole("button", { name }).first();
  const popover = page.getByRole("dialog", { name });
  await clickUntil(entry, () => expect(popover).toBeVisible());
  const button = (label: string) =>
    popover.getByRole("button", { name: label, exact: true });
  return { ...me, ev, entry, popover, button };
}

test("Confirm from the keyboard, Accept spot in the popover leaves focus on Cancel sign-up, in the popover", async ({
  browser,
}) => {
  skipPhones();
  const s = await openPopover(browser, "held");
  try {
    await pressEnter(s.button("Accept spot"));
    await expect.poll(s.mine).toEqual({ signedUp: 1, waiting: 0 });
    await focusHeld(s.popover, s.button("Cancel sign-up"));
  } finally {
    await s.context.close();
  }
});

test("Confirm from the keyboard, Sign up and then Cancel sign-up in the popover each leave focus on the button that replaced them", async ({
  browser,
}) => {
  skipPhones();
  const s = await openRoomPopover(browser, false);
  try {
    await pressEnter(s.button("Sign up"));
    await expect.poll(() => activeIds(s.ev.id)).toEqual([s.member.id]);
    await focusHeld(s.popover, s.button("Cancel sign-up"));

    await pressEnter(s.button("Cancel sign-up"));
    await expect.poll(() => activeIds(s.ev.id)).toEqual([]);
    await focusHeld(s.popover, s.button("Sign up"));
  } finally {
    await s.context.close();
  }
});

test("Confirm from the keyboard, Leave waiting list in the popover of a still full event leaves focus on Join waiting list", async ({
  browser,
}) => {
  skipPhones();
  const s = await openPopover(browser, "behind");
  try {
    await pressEnter(s.button("Leave waiting list"));
    await expect.poll(async () => (await s.mine()).waiting).toBe(0);
    await focusHeld(s.popover, s.button("Join waiting list"));
  } finally {
    await s.context.close();
  }
});

test("Confirm from the keyboard, Leave waiting list in the popover of an event that now has room leaves focus on Sign up", async ({
  browser,
}) => {
  skipPhones();
  const s = await openPopover(browser, "behind");
  try {
    await expect(s.button("Leave waiting list")).toBeVisible();
    // The spot is freed and nobody else is in line.
    await freeSpot(s.ev.id);
    const others = (await waitingIds(s.ev.id)).filter((id) => id !== s.me.id);
    for (const id of others) {
      await getDb()
        .delete(eventWaitlist)
        .where(
          and(
            eq(eventWaitlist.eventId, s.ev.id),
            eq(eventWaitlist.memberId, id),
          ),
        );
    }
    await pressEnter(s.button("Leave waiting list"));
    await expect.poll(s.mine).toEqual({ signedUp: 0, waiting: 0 });
    await focusHeld(s.popover, s.button("Sign up"));
  } finally {
    await s.context.close();
  }
});

test("Confirm from the keyboard, closing or cancelling the popover's Join waiting list dialog brings the popover back with focus on Join waiting list, and joining with focus on Leave waiting list", async ({
  browser,
}) => {
  skipPhones();
  const s = await openFullPopover(browser, 2);
  try {
    const { page, popover } = s;
    const join = popover.getByRole("button", {
      name: "Join waiting list",
      exact: true,
    });
    const d = dialog(page, "Join waiting list");
    const openDialog = async () => {
      await pressEnter(join);
      await expect(d.getByText("You'd be 3rd in line.")).toBeVisible();
      await expect(popover).toHaveCount(0);
    };

    await openDialog();
    await page.keyboard.press("Escape");
    await expect(d).toHaveCount(0);
    await focusHeld(popover, join);

    await openDialog();
    await pressEnter(d.getByRole("button", { name: "Cancel" }));
    await expect(d).toHaveCount(0);
    await focusHeld(popover, join);
    expect(await waitingIds(s.ev.id)).not.toContain(s.member.id);

    await openDialog();
    await pressEnter(d.getByRole("button", { name: "Join waiting list" }));
    await expect(d).toHaveCount(0);
    await expect
      .poll(async () => (await waitingIds(s.ev.id)).at(-1))
      .toBe(s.member.id);
    // Without the popover being opened again.
    await expect(
      popover.getByText("You're 3rd on the waiting list."),
    ).toBeVisible();
    await focusHeld(
      popover,
      popover.getByRole("button", { name: "Leave waiting list" }),
    );
  } finally {
    await s.context.close();
  }
});

test("Confirm from the keyboard, a refused Cancel sign-up that leaves no button in the popover moves focus to the event's title", async ({
  browser,
}) => {
  skipPhones();
  const s = await openRoomPopover(browser, true);
  try {
    await expect(s.button("Cancel sign-up")).toBeVisible();
    // Sign-ups lock after the popover opened.
    await getDb()
      .update(events)
      .set({ signUpsLockAt: new Date(Date.now() - 60_000) })
      .where(eq(events.id, s.ev.id));

    await pressEnter(s.button("Cancel sign-up"));
    await expect(s.button("Cancel sign-up")).toHaveCount(0);
    expect(await activeIds(s.ev.id)).toEqual([s.member.id]);
    await focusHeld(
      s.popover,
      s.popover.getByRole("link", { name: s.ev.title, exact: true }),
      "Tab",
    );
  } finally {
    await s.context.close();
  }
});

test("Confirm from the keyboard, closing the popover with Escape or its Close button puts focus on the event on the calendar, where Enter opens it again", async ({
  browser,
}) => {
  skipPhones();
  const s = await openRoomPopover(browser, false);
  try {
    const { page, popover, entry } = s;
    const reopen = async () => {
      await expect(popover).toHaveCount(0);
      await expect(entry).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(popover).toBeVisible();
      await expect(popover.locator(":focus")).toHaveCount(1);
    };

    await expect(popover.locator(":focus")).toHaveCount(1);
    await page.keyboard.press("Escape");
    await reopen();

    await pressEnter(
      popover.getByRole("button", { name: "Close", exact: true }),
    );
    await reopen();
  } finally {
    await s.context.close();
  }
});
