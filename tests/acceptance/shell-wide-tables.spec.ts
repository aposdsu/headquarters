import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createStoreItem, placeOrder } from "../../server/actions/store.ts";
import { getDb } from "../../server/db/index.ts";
import {
  eventCredits,
  events,
  eventSignUps,
  members,
} from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { officer } from "./closing-helpers";
import { arrangeDues, makeTreasurer } from "./dues-helpers";
import { officerWith, openTable } from "./officer-table-helpers";
import {
  makeRequirement,
  openProgress,
  progressScene,
  rowOf,
} from "./reports-helpers";
import { makeAccountType, makeMember, searchField } from "./roster-helpers";
import { tag } from "./shared-files-helpers";
import { click, needsDatabase } from "./shell-helpers";

// A table with more columns than fit scrolls inside its own box. The page
// around it never does: nothing in a far column, seen or only spoken, may make
// the page wider than the window and let it slide into empty space.

needsDatabase();

const PHONE = { width: 390, height: 844 };
const SMALL_PHONE = { width: 320, height: 844 };
const TABLET = { width: 820, height: 1180 };

const onlyIn = (project: "phone" | "desktop") =>
  test.skip(test.info().project.name !== project, `Runs in the ${project} run`);

/** Whether the first table on the page is in a box that scrolls sideways. */
const tableScrolls = (page: Page) =>
  page
    .getByRole("main")
    .getByRole("table")
    .or(page.getByRole("main").getByRole("grid"))
    .first()
    .evaluate((table) => {
      for (let box = table.parentElement; box; box = box.parentElement) {
        if (box === document.body) break;
        if (
          box.scrollWidth > box.clientWidth &&
          /auto|scroll/.test(getComputedStyle(box).overflowX)
        )
          return true;
      }
      return false;
    });

/** How wide the page is, and how far it goes when asked to scroll right. */
const pageSideways = (page: Page) =>
  page.evaluate(() => {
    const width = document.scrollingElement!.scrollWidth;
    window.scrollTo({ left: 10_000, behavior: "instant" });
    const moved = window.scrollX;
    window.scrollTo({ left: 0, behavior: "instant" });
    return { width, moved };
  });

type Wide = {
  name: string;
  size: { width: number; height: number };
  /** The table has more columns than fit at this width. */
  scrolls: boolean;
  /** The table rearranges to fit at this width, so it mustn't scroll. */
  fits?: boolean;
  /** Signs in and leaves the page open with its rows showing. */
  open: () => Promise<void>;
};

/** Visits every page and says what's wrong on each, so one can't hide another. */
async function walkPages(page: Page, pages: Wide[]) {
  const failures: string[] = [];
  for (const { name, size, scrolls, fits, open } of pages) {
    await page.setViewportSize(size);
    await page.context().clearCookies();
    await open();
    const where = `${name} at ${size.width}`;
    if (scrolls && !(await tableScrolls(page)))
      failures.push(`${where}: the table doesn't scroll sideways`);
    if (fits && (await tableScrolls(page)))
      failures.push(`${where}: the table scrolls sideways`);
    const { width, moved } = await pageSideways(page);
    if (width > size.width || moved > 0)
      failures.push(
        `${where}: the page is ${width}px wide and slides ${moved}px sideways`,
      );
  }
  expect(failures, failures.join("\n")).toEqual([]);
}

/** `count` closed events in May 2011, a month no other test dates events in. */
async function eventsInOneMonth(mark: string, count: number) {
  const db = getDb();
  const requirement = await makeRequirement(`Wide ${mark}`, "hours");
  const member = await makeMember({ lastName: `Came${mark}` });
  // Someone who didn't sign up, whose cells hold words only spoken.
  await makeMember({ lastName: `Missed${mark}` });
  for (let i = 1; i <= count; i++) {
    const startsAt = new Date(`2011-05-0${i}T19:00:00Z`);
    const [event] = await db
      .insert(events)
      .values({
        title: `Neighborhood cleanup number ${i} ${mark}`,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 60 * 60_000),
        closedAt: startsAt,
        closeApprovedAt: startsAt,
      })
      .returning({ id: events.id });
    await db.insert(eventCredits).values({
      eventId: event!.id,
      kind: "attending",
      position: 0,
      requirementId: requirement.id,
      amount: 60,
    });
    await db
      .insert(eventSignUps)
      .values({ eventId: event!.id, memberId: member.id });
  }
}

/**
 * The pages with wide tables, at one width. `scrolls` is true where the table
 * has too many columns to fit: on every page on a phone, and on a tablet too on
 * the ones with the most columns. The page itself is checked either way.
 */
function wideTables(page: Page, size: Wide["size"]): Wide[] {
  const context = page.context();
  const main = page.getByRole("main");
  const phone = size.width < 768;
  let scene: Awaited<ReturnType<typeof progressScene>>;

  return [
    {
      name: "Manage members",
      size,
      scrolls: true,
      open: async () => {
        const mark = tag();
        const roster = await officerWith(
          "manage-the-roster",
          "edit-member-details",
        );
        await makeMember({ lastName: `Wide${mark}` });
        await signIn(context, roster.email);
        await openTable(page, mark);
        await expect(
          main.getByRole("row").filter({ hasText: `Wide${mark}` }),
        ).toBeVisible();
      },
    },
    {
      name: "Store orders",
      size,
      scrolls: phone,
      open: async () => {
        const mark = tag();
        const manager = await officer(`Store${mark}`, "manage-the-store");
        const buyer = await makeMember({
          lastName: `Buyer${mark}`,
          signIn: true,
        });
        const item = await createStoreItem(
          getDb(),
          { memberId: manager.id },
          {
            name: `Chapter sweatshirt ${mark}`,
            sizes: [{ size: "M", price: "35.00" }],
          },
        );
        if (!item.ok) throw new Error(JSON.stringify(item));
        const order = await placeOrder(
          getDb(),
          { memberId: buyer.id },
          { itemId: item.data.id, size: "M", quantity: 1 },
        );
        if (!order.ok) throw new Error(JSON.stringify(order));
        await signIn(context, manager.email);
        await page.goto("/store");
        await click(page.getByRole("tab", { name: /^Orders/ }));
        await expect(
          main.getByRole("row").filter({ hasText: `Buyer${mark}` }),
        ).toBeVisible();
      },
    },
    // On a phone it is a list, not a table, so it has no place in this walk.
    ...(phone
      ? []
      : [
          {
            name: "Balances",
            size,
            scrolls: false,
            fits: true,
            open: async () => {
              const mark = tag();
              const type = await makeAccountType(`Wide dues ${mark}`);
              const treasurer = await makeTreasurer(`Money${mark}`);
              await makeMember({ lastName: `Owes${mark}`, typeId: type.id });
              await arrangeDues(treasurer, type.id, "85.00");
              await signIn(context, treasurer.email);
              await page.goto("/money");
              await searchField(page).fill(mark);
              await expect(
                main.getByRole("table").getByRole("link"),
              ).toHaveCount(1);
            },
          },
        ]),
    {
      name: "Member progress",
      size,
      scrolls: true,
      open: async () => {
        scene = await progressScene();
        const viewer = await officer(`Views${scene.t}`, "view-reports");
        await signIn(context, viewer.email);
        await openProgress(page, scene.t);
        await expect(rowOf(page, scene.behind)).toHaveCount(1);
      },
    },
    {
      name: "A requirement's progress",
      size,
      scrolls: phone,
      // Uses the members and requirements made for Member progress above.
      open: async () => {
        const adder = await officer(`Adds${scene.t}`, "add-credit-by-hand");
        await signIn(context, adder.email);
        await page.goto(`/requirements/${scene.service.id}`);
        await expect(
          main.getByRole("row").filter({ hasText: scene.behind.lastName }),
        ).toBeVisible();
      },
    },
    {
      name: "Attendance",
      size,
      scrolls: true,
      open: async () => {
        const mark = tag();
        const viewer = await officer(`Sees${mark}`, "view-reports");
        await eventsInOneMonth(mark, 6);
        await signIn(context, viewer.email);
        await page.goto("/reports/attendance?from=2011-05-01&to=2011-05-31");
        await expect(
          main.getByRole("link", { name: new RegExp(`number 6 ${mark}`) }),
        ).toBeVisible();
      },
    },
  ];
}

test("Confirm on a phone a wide table scrolls sideways and never takes the page with it, on every page that has one", async ({
  page,
}) => {
  onlyIn("phone");
  test.slow();
  await walkPages(page, [
    ...wideTables(page, PHONE),
    {
      name: "Notification settings",
      // Narrower than its three columns need, so the checkboxes go under
      // each kind's words instead.
      size: SMALL_PHONE,
      scrolls: false,
      fits: true,
      open: async () => {
        const member = await makeMember({
          lastName: `Choices${tag()}`,
          signIn: true,
        });
        await signIn(page.context(), member.email);
        await page.goto("/settings/notifications");
        for (const channel of ["Push", "Email"]) {
          const choice = page.getByRole("main").getByRole("checkbox", {
            name: `An event you signed up for is cancelled, ${channel}`,
            exact: true,
          });
          await choice.scrollIntoViewIfNeeded();
          await expect(choice).toBeVisible();
          // All of it, so it isn't clipped by the box around the table.
          await expect(choice).toBeInViewport({ ratio: 1 });
        }
      },
    },
  ]);
});

test("Confirm on a tablet a wide table scrolls sideways and never takes the page with it, on every page that has one", async ({
  page,
}) => {
  onlyIn("desktop");
  test.slow();
  await walkPages(page, wideTables(page, TABLET));
});

test("Confirm the removed members table, at the narrowest width it's a table, scrolls sideways and never takes the page with it", async ({
  page,
}) => {
  onlyIn("desktop");
  await walkPages(page, [
    {
      name: "Removed members",
      size: { width: 1024, height: 900 },
      scrolls: true,
      open: async () => {
        // Names that can't wrap, the remover's too, so the table can't fit.
        const mark = tag();
        const long = "Featherstonehaughvanderbiltworthington";
        const remover = await officer(`${long}${mark}`, "remove-members");
        const gone = await makeMember({ lastName: `Gone${long}${mark}` });
        await getDb()
          .update(members)
          .set({ removedAt: new Date(), removedByMemberId: remover.id })
          .where(eq(members.id, gone.id));
        await signIn(page.context(), remover.email);
        await page.goto("/members/removed");
        await expect(
          page
            .getByRole("main")
            .getByRole("row")
            .filter({ hasText: `Gone${long}${mark}` }),
        ).toBeVisible();
      },
    },
  ]);
});
