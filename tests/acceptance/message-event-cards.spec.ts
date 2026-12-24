// Events shared in a chat: adding one, its card in every state, and signing up
// from it. Signing up uses the signed-in app, whose chats are the stand-in
// service's, with a real event. The other tests use the test-only Messages page
// (see messages-page.spec.ts) and answer /api/messages/events themselves, so
// they can choose what a card is told. What HQ answers is tested in
// message-event-cards.test.ts.
import type { Locator, Page, Route } from "@playwright/test";
import { and, eq, isNull } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import {
  events as eventTable,
  eventSignUps,
  eventWaitlist,
} from "../../server/db/schema.ts";
import type { SharedEvent } from "../../lib/messages/shared-event.ts";
import { signIn } from "../support/auth";
import { switchOn } from "../support/switches";
import { checkAccessibility, expect, test } from "../support/test";
import { makeAudienceEvent } from "./events-helpers";
import { sidewaysScroll } from "./layout-helpers";
import { main, makeMember, tag } from "./roster-helpers";
import { click, needsDatabase, shot } from "./shell-helpers";

needsDatabase();

const PAGE = "/test/components/messages?chat=jl";
const API = "**/api/messages/events*";

const log = (page: Page) => page.getByRole("log");
const box = (page: Page) =>
  page.getByRole("textbox", { name: "Message Jordan Lee", exact: true });
const button = (scope: Page | Locator, name: string | RegExp) =>
  scope.getByRole("button", { name, exact: typeof name === "string" });
const dialog = (page: Page) => page.getByRole("dialog");

const idOf = (n: number) =>
  `0b7a5f0e-1c2d-4e3f-8a9b-${String(n).padStart(12, "0")}`;
const madeUp = (n: number, more: Partial<SharedEvent> = {}): SharedEvent => ({
  id: idOf(n),
  title: `Beach cleanup ${n}`,
  when: "Thu, Mar 18 · 2:00–5:00 PM",
  place: "De Anza Cove",
  spots: { taken: 14, limit: 20 },
  counts: "Service · 3 hours",
  standing: { is: "can-sign-up" },
  ...more,
});

/** Answers for HQ with these events, and notes which were asked for. */
async function answerWith(
  page: Page,
  events: SharedEvent[],
  {
    everyone = true,
    overlaps,
    posted = [],
  }: {
    everyone?: boolean;
    overlaps?: Record<string, string>;
    /** Collects what HQ was asked about who can see an event. */
    posted?: unknown[];
  } = {},
) {
  const asked: string[][] = [];
  await page.route(API, async (route: Route) => {
    const request = route.request();
    if (request.method() === "POST") {
      posted.push(request.postDataJSON());
      return route.fulfill({ json: { everyone } });
    }
    const params = new URL(request.url()).searchParams;
    if (params.has("upcoming")) return route.fulfill({ json: { events } });
    const ids = params.get("ids")!.split(",");
    asked.push(ids);
    const lines: unknown[] = [
      { events: events.filter((event) => ids.includes(event.id)) },
      ...(overlaps ? [{ overlaps }] : []),
    ];
    return route.fulfill({
      contentType: "application/x-ndjson",
      body: lines.map((line) => `${JSON.stringify(line)}\n`).join(""),
    });
  });
  return asked;
}

const addressOf = (page: Page, id: string) =>
  `${new URL(page.url()).origin}/events/${id}`;

/** Pastes an event's link and sends it. */
async function share(page: Page, event: { id: string; title?: string }) {
  await box(page).fill(addressOf(page, event.id));
  if (event.title) {
    await expect(button(page, `Remove ${event.title}`)).toBeVisible();
  }
  await click(button(page, "Send"));
}

/** How many sign-ups this member holds for the event. */
const signedUp = async (eventId: string, memberId: string) =>
  (
    await getDb()
      .select()
      .from(eventSignUps)
      .where(
        and(
          eq(eventSignUps.eventId, eventId),
          eq(eventSignUps.memberId, memberId),
          isNull(eventSignUps.cancelledAt),
        ),
      )
  ).length;

test("Confirm an event chosen in a chat is sent as a card, signing up from it can be undone, and the event's page says the same", async ({
  context,
  page,
}, testInfo) => {
  test.skip(!switchOn("messages"), "Private messages are off.");
  const t = tag();
  const title = `Shared cleanup ${t}`;
  const id = await makeAudienceEvent({ title });
  const me = await makeMember({ lastName: `Cards${t}`, signIn: true });
  await signIn(context, me.email);
  await page.goto("/messages");
  await click(page.getByRole("link", { name: /^Jordan Lee/ }).first());

  await click(button(page, "Add photos, a file, an event or a poll"));
  await click(button(dialog(page), "Event"));
  await expect(
    page.getByRole("heading", { name: "Share an event" }),
  ).toBeVisible();
  await dialog(page)
    .getByRole("searchbox", { name: "Search upcoming events" })
    .fill(t);
  await shot(page, testInfo, "share-an-event");
  await checkAccessibility(page);
  await click(button(dialog(page), new RegExp(title)));
  await expect(dialog(page)).toHaveCount(0);
  await expect(button(page, `Remove ${title}`)).toBeVisible();
  await shot(page, testInfo, "event-above-the-box");
  await click(button(page, "Send"));

  const card = log(page);
  await expect(card.getByRole("link", { name: title })).toHaveAttribute(
    "href",
    `/events/${id}`,
  );
  await expect(card.getByText("0 signed up")).toBeVisible();
  await expect(button(page, `Remove ${title}`)).toHaveCount(0);
  await click(button(card, "Sign up"));
  await expect(page.getByText("Signed up.", { exact: true })).toBeVisible();
  await expect(card.getByText("You're signed up")).toBeVisible();
  await expect.poll(() => signedUp(id, me.id)).toBe(1);
  await expect(card.getByText("1 signed up")).toBeVisible();
  await shot(page, testInfo, "event-card-signed-up");
  await click(button(page, "Undo"));
  await expect(button(card, "Sign up")).toBeVisible();
  await expect(card.getByText("0 signed up")).toBeVisible();
  await expect.poll(() => signedUp(id, me.id)).toBe(0);

  await click(button(card, "Sign up"));
  await expect(card.getByText("You're signed up")).toBeVisible();
  await click(card.getByRole("link", { name: title }));
  await expect(page).toHaveURL(new RegExp(`/events/${id}$`));
  await expect(
    main(page).getByText("You're signed up").filter({ visible: true }).first(),
  ).toBeVisible();
});

test("Confirm every state a card can be in says what was designed", async ({
  page,
}, testInfo) => {
  const states: [Partial<SharedEvent>, says: string, leadsTo: string | null][] =
    [
      [{ standing: { is: "cancelled" } }, "Cancelled", null],
      [{ standing: { is: "over" } }, "This event is over", null],
      [
        { standing: { is: "not-for-you" } },
        "Only some people can sign up",
        null,
      ],
      [
        { standing: { is: "not-open", opens: "Tue, Mar 16 at 5:00 PM" } },
        "Sign-ups open Tue, Mar 16 at 5:00 PM",
        null,
      ],
      [{ standing: { is: "signed-up" } }, "You're signed up", "View event"],
      [{ standing: { is: "locked" } }, "Sign-ups are locked", null],
      [
        { standing: { is: "held" } },
        "A spot is held for you",
        "Accept or decline",
      ],
      [{ standing: { is: "waiting", place: 4 } }, "You're 4th in line", null],
      [
        { standing: { is: "full", hasWaitlist: true } },
        "This event is full",
        "Join the waiting list",
      ],
    ];
  const events = states.map(([more], i) => madeUp(i + 1, more));
  await answerWith(page, events);
  await page.goto(PAGE);
  for (const [i, [, says, leadsTo]] of states.entries()) {
    const event = events[i]!;
    await share(page, event);
    const card = log(page)
      .locator("[data-row]")
      .filter({ has: page.getByRole("link", { name: event.title }) });
    await expect(card.getByText(says, { exact: true })).toBeVisible();
    await expect(card.getByText(event.when)).toBeVisible();
    await expect(card.getByText("De Anza Cove")).toBeVisible();
    await expect(card.getByText("14 of 20 spots")).toBeVisible();
    await expect(card.getByText("Service · 3 hours")).toBeVisible();
    for (const other of [
      "View event",
      "Accept or decline",
      "Join the waiting list",
    ].filter((name) => name !== leadsTo)) {
      await expect(card.getByRole("link", { name: other })).toHaveCount(0);
    }
    await expect(button(card, "Sign up")).toHaveCount(0);
    if (leadsTo) {
      await expect(card.getByRole("link", { name: leadsTo })).toHaveAttribute(
        "href",
        `/events/${event.id}`,
      );
    }
    await shot(page, testInfo, `event-card-${event.standing.is}`);
  }
  await checkAccessibility(page);
  expect(await sidewaysScroll(page)).toBe(0);
});

const ROOM = "There's room now, so you can sign up.";

test("Confirm a card for someone in line says there's room and offers Sign up, not leaving the list", async ({
  page,
}, testInfo) => {
  const withRoom = madeUp(1, {
    standing: { is: "waiting", place: 4, room: true },
  });
  const full = madeUp(2, {
    spots: { taken: 20, limit: 20 },
    standing: { is: "waiting", place: 4 },
  });
  const opens = "Tue, Mar 16 at 5:00 PM";
  const early = madeUp(3, {
    standing: { is: "waiting", place: 4, opens },
  });
  const passedOver = madeUp(4, {
    standing: { is: "not-for-you", inLine: true },
  });
  await answerWith(page, [withRoom, full, early, passedOver]);
  await page.goto(PAGE);
  await share(page, withRoom);
  await share(page, full);
  await share(page, early);
  await share(page, passedOver);
  const cardOf = (event: SharedEvent) =>
    log(page)
      .locator("[data-row]")
      .filter({ has: page.getByRole("link", { name: event.title }) });

  const card = cardOf(withRoom);
  const parts = [
    card.getByText("You're 4th in line", { exact: true }),
    card.getByText(ROOM, { exact: true }),
    button(card, "Sign up"),
  ];
  const tops: number[] = [];
  for (const part of parts) {
    await expect(part).toBeVisible();
    await part.scrollIntoViewIfNeeded();
    // Measured from the card, so scrolling between readings doesn't count.
    tops.push(
      await part.evaluate(
        (el) =>
          el.getBoundingClientRect().top -
          el.closest("[data-row]")!.getBoundingClientRect().top,
      ),
    );
  }
  expect(tops, "in line, then room, then the button").toEqual(
    [...tops].sort((a, b) => a - b),
  );
  await expect(button(card, "Leave waiting list")).toHaveCount(0);
  await expect(
    card.getByRole("link", { name: "Leave waiting list" }),
  ).toHaveCount(0);

  await expect(
    cardOf(full).getByText("You're 4th in line", { exact: true }),
  ).toBeVisible();
  await expect(cardOf(full).getByText(ROOM)).toHaveCount(0);
  await expect(button(cardOf(full), "Sign up")).toHaveCount(0);

  // In line before sign-ups open: their place, then when they open.
  const inLine = cardOf(early).getByText("You're 4th in line", { exact: true });
  const when = cardOf(early).getByText(`Sign-ups open ${opens}.`, {
    exact: true,
  });
  await expect(inLine).toBeVisible();
  await expect(when).toBeVisible();
  expect((await when.boundingBox())!.y).toBeGreaterThan(
    (await inLine.boundingBox())!.y,
  );
  await expect(cardOf(early).getByText(ROOM)).toHaveCount(0);
  await expect(button(cardOf(early), "Sign up")).toHaveCount(0);

  // Who can sign up was narrowed while they waited.
  const only = cardOf(passedOver).getByText("Only some people can sign up", {
    exact: true,
  });
  const keep = cardOf(passedOver).getByText(
    "You keep your place in line in case that changes.",
    { exact: true },
  );
  await expect(only).toBeVisible();
  await expect(keep).toBeVisible();
  expect((await keep.boundingBox())!.y).toBeGreaterThan(
    (await only.boundingBox())!.y,
  );
  await expect(
    cardOf(passedOver).getByText(/You're \d+\w\w in line/),
  ).toHaveCount(0);
  await expect(button(cardOf(passedOver), "Sign up")).toHaveCount(0);
  await checkAccessibility(page);
  await shot(page, testInfo, "event-card-waiting-with-room");
});

test("Confirm signing up from a card while in line takes them off the list, and Undo leaves them on neither", async ({
  context,
  page,
}) => {
  test.skip(!switchOn("messages"), "Private messages are off.");
  test.skip(!switchOn("waiting-list"), "Waiting lists are off.");
  const t = tag();
  const title = `Room again ${t}`;
  const id = await makeAudienceEvent({ title });
  await getDb()
    .update(eventTable)
    .set({ attendanceLimit: 2 })
    .where(eq(eventTable.id, id));
  const me = await makeMember({ lastName: `Room${t}`, signIn: true });
  // No action leaves someone waiting while there is room.
  await getDb().insert(eventWaitlist).values({ eventId: id, memberId: me.id });
  const waiting = async () =>
    (
      await getDb()
        .select()
        .from(eventWaitlist)
        .where(
          and(eq(eventWaitlist.eventId, id), eq(eventWaitlist.memberId, me.id)),
        )
    ).length;
  await signIn(context, me.email);
  await page.goto("/messages");
  await click(page.getByRole("link", { name: /^Jordan Lee/ }).first());
  await box(page).fill(addressOf(page, id));
  await expect(button(page, `Remove ${title}`)).toBeVisible();
  await click(button(page, "Send"));

  const card = log(page);
  await expect(card.getByText("You're 1st in line")).toBeVisible();
  await expect(card.getByText(ROOM)).toBeVisible();
  await click(button(card, "Sign up"));
  await expect(card.getByText("You're signed up")).toBeVisible();
  await expect.poll(() => signedUp(id, me.id)).toBe(1);
  await expect.poll(waiting).toBe(0);
  await expect(card.getByText(ROOM)).toHaveCount(0);

  await click(button(page, "Undo"));
  await expect(button(card, "Sign up")).toBeVisible();
  await expect(card.getByText("0 of 2 spots")).toBeVisible();
  await expect(card.getByText(/in line/)).toHaveCount(0);
  await expect(card.getByText(ROOM)).toHaveCount(0);
  expect(await signedUp(id, me.id)).toBe(0);
  expect(await waiting()).toBe(0);
});

test("Confirm a card says what the event overlaps, in light and dark", async ({
  page,
}, testInfo) => {
  const event = madeUp(1);
  await answerWith(page, [event], {
    overlaps: { [event.id]: "Study night" },
  });
  await page.goto(PAGE);
  await share(page, event);
  await expect(log(page).getByText("Overlaps Study night")).toBeVisible();
  await expect(button(log(page), "Sign up")).toBeVisible();
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await checkAccessibility(page);
    await shot(page, testInfo, `event-card-overlaps-${colorScheme}`);
  }
});

test("Confirm someone who can't see an event gets only its link, whatever the reason", async ({
  page,
}, testInfo) => {
  const event = madeUp(1);
  const hidden = idOf(2);
  await answerWith(page, [event]);
  await page.goto(PAGE);
  await expect(box(page)).toBeVisible();
  for (const id of [event.id, hidden]) {
    await page.evaluate((shared) => {
      const detail = {
        kind: "receive",
        chat: "jl",
        from: "jl",
        text: "",
        event: shared,
      };
      window.dispatchEvent(new CustomEvent("messages-test", { detail }));
    }, id);
  }
  await expect(
    log(page).getByRole("link", { name: event.title }),
  ).toBeVisible();
  await expect(
    log(page).getByRole("link", { name: addressOf(page, hidden) }),
  ).toBeVisible();
  await expect(log(page).getByText("14 of 20 spots")).toHaveCount(1);
  await shot(page, testInfo, "event-link-only");

  // Nor can they share it: its link stays a link in the box.
  await box(page).fill(addressOf(page, hidden));
  await expect(button(page, /^Remove /)).toHaveCount(0);
  await expect(box(page)).toHaveValue(addressOf(page, hidden));
});

test("Confirm the sender is told when only some people in the chat can see the event, and taking it off puts its link back", async ({
  page,
}, testInfo) => {
  const event = madeUp(1);
  const posted: { event?: string; people?: string[] }[] = [];
  await answerWith(page, [event], { everyone: false, posted });
  await page.goto(PAGE);
  const address = addressOf(page, event.id);
  await box(page).fill(`Come along ${address}`);
  await expect(box(page)).toHaveValue(/^Come along ?$/);
  await expect(
    page.getByText(
      "Only some people in this chat can see this event. The others get just the link.",
    ),
  ).toBeVisible();
  await shot(page, testInfo, "event-only-some-see");
  // HQ is asked about this event and both people in the chat.
  expect(posted).toHaveLength(1);
  expect(posted[0]!.event).toBe(event.id);
  expect(new Set(posted[0]!.people).size).toBe(2);
  await click(button(page, `Remove ${event.title}`));
  await expect(box(page)).toHaveValue(`Come along ${address}`);
  await expect(button(page, `Remove ${event.title}`)).toHaveCount(0);
});

test("Confirm /event opens Share an event with what was typed after it, Back closes it, and the one chosen is sent as a card with no warning when everyone can see it", async ({
  page,
}) => {
  const posted: unknown[] = [];
  const study = madeUp(2, { title: "Study night" });
  await answerWith(page, [madeUp(1), study], { posted });
  await page.goto(PAGE);
  await box(page).fill("/event study");
  await click(button(page, "Send"));
  const sheet = dialog(page);
  await expect(button(sheet, /^Study night/)).toBeVisible();
  await expect(button(sheet, /^Beach cleanup/)).toHaveCount(0);
  await sheet.getByRole("searchbox").fill("nothing like it");
  await expect(
    sheet.getByText('No upcoming events match "nothing like it".'),
  ).toBeVisible();
  await page.goBack();
  await expect(sheet).toHaveCount(0);
  await expect(box(page)).toBeVisible();

  await box(page).fill("/event study");
  await click(button(page, "Send"));
  await click(button(sheet, /^Study night/));
  await expect(button(page, "Remove Study night")).toBeVisible();
  await expect.poll(() => posted.length).toBe(1);
  await click(button(page, "Send"));
  await expect(
    log(page).getByRole("link", { name: "Study night" }),
  ).toHaveAttribute("href", `/events/${study.id}`);
  await expect(page.getByText(/Only some people in this chat/)).toHaveCount(0);
});

test("Confirm Share an event that gets no answer ends in Try again, and the sender is told when HQ couldn't say who can see the event", async ({
  page,
}, testInfo) => {
  const event = madeUp(1);
  let answers = false;
  await page.route(API, async (route) => {
    const request = route.request();
    if (request.method() === "POST") return route.fulfill({ status: 500 });
    if (!request.url().includes("upcoming")) {
      return route.fulfill({
        contentType: "application/x-ndjson",
        body: `${JSON.stringify({ events: [event] })}\n`,
      });
    }
    // The first is never answered.
    if (answers) return route.fulfill({ json: { events: [event] } });
    answers = true;
  });
  await page.goto(PAGE);
  await box(page).fill("/event");
  await click(button(page, "Send"));
  const again = button(dialog(page), "Try again");
  await expect(again).toBeVisible({ timeout: 20_000 });
  await click(again);
  await click(button(dialog(page), /^Beach cleanup 1/));
  await expect(
    page.getByText(/^Couldn't check who in this chat can see this event\./),
  ).toBeVisible();
  await shot(page, testInfo, "event-who-sees-unknown");
});

test("Confirm a look-alike address on another site is only a link", async ({
  page,
}) => {
  const event = madeUp(1);
  const asked = await answerWith(page, [event]);
  await page.goto(PAGE);
  const address = `https://else.example/events/${event.id}`;
  await box(page).fill(address);
  await click(button(page, "Send"));
  await expect(log(page).getByRole("link", { name: address })).toBeVisible();
  await expect(log(page).getByText(event.title)).toHaveCount(0);
  expect(asked).toEqual([]);
});

test("Confirm 10 cards that come on screen together are read in one request, an hour open asks nothing more, and one back on screen is read again", async ({
  page,
}) => {
  const events = Array.from({ length: 10 }, (_, i) => madeUp(i + 1));
  const asked = await answerWith(page, events);
  await page.clock.install();
  const { width } = page.viewportSize()!;
  // Tall enough that all ten are on screen as they arrive.
  await page.setViewportSize({ width, height: 3200 });
  await page.goto(PAGE);
  await expect(box(page)).toBeVisible();
  await page.evaluate(
    (ids) => {
      for (const event of ids) {
        const detail = {
          kind: "receive",
          chat: "jl",
          from: "jl",
          text: "",
          event,
        };
        window.dispatchEvent(new CustomEvent("messages-test", { detail }));
      }
    },
    events.map((e) => e.id),
  );
  await expect(log(page).getByText("14 of 20 spots")).toHaveCount(10);
  expect(asked.map((ids) => [...ids].sort())).toEqual([
    events.map((e) => e.id),
  ]);

  await page.clock.fastForward("01:00:00");
  await page.clock.runFor(1000);
  expect(asked, "nothing is asked on a timer").toHaveLength(1);

  // A short window leaves cards off screen; going between the ends of the chat
  // brings them back.
  await page.setViewportSize({ width, height: 700 });
  const card = (i: number) =>
    log(page).getByRole("link", { name: events[i]!.title, exact: true });
  for (const i of [9, 0, 9]) {
    await card(i).scrollIntoViewIfNeeded();
    await expect(card(i)).toBeInViewport();
  }
  await expect.poll(() => asked.length).toBeGreaterThan(1);
});

test("Confirm signing up from a card after the last spot has gone says the event is full, and the card shows it", async ({
  context,
  page,
}) => {
  test.skip(!switchOn("messages"), "Private messages are off.");
  const t = tag();
  const title = `Last spot ${t}`;
  const id = await makeAudienceEvent({ title });
  await getDb()
    .update(eventTable)
    .set({ attendanceLimit: 1 })
    .where(eq(eventTable.id, id));
  const me = await makeMember({ lastName: `Late${t}`, signIn: true });
  const other = await makeMember({ lastName: `First${t}` });
  await signIn(context, me.email);
  await page.goto("/messages");
  await click(page.getByRole("link", { name: /^Jordan Lee/ }).first());
  await box(page).fill(addressOf(page, id));
  await expect(button(page, `Remove ${title}`)).toBeVisible();
  await click(button(page, "Send"));
  const card = log(page);
  await expect(card.getByText("0 of 1 spots")).toBeVisible();
  await expect(button(card, "Sign up")).toBeVisible();

  await getDb()
    .insert(eventSignUps)
    .values({ eventId: id, memberId: other.id });
  await click(button(card, "Sign up"));

  await expect(
    page.getByText("This event is full.", { exact: true }),
  ).toBeVisible();
  await expect(
    card.getByText("This event is full", { exact: true }),
  ).toBeVisible();
  await expect(card.getByText("1 of 1 spots")).toBeVisible();
  await expect(button(card, "Sign up")).toHaveCount(0);
  expect(await signedUp(id, me.id)).toBe(0);
});
