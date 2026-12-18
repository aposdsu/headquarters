import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { signIn } from "../support/auth";
import { test, expect } from "../support/test";
import { getDb } from "../../server/db/index.ts";
import { eventWaitlist } from "../../server/db/schema.ts";
import { eq } from "drizzle-orm";
import { createEvent, signUpForEvent } from "../../server/actions/events.ts";
import { createRequirement } from "../../server/actions/requirements.ts";
import { execMemberId } from "./events-helpers";
import { makeMember } from "./roster-helpers";
import {
  SEEDED,
  click,
  control,
  isPhone,
  needsDatabase,
  shot,
} from "./shell-helpers";

// The waiting list's chapter setting ("Members can choose Ask me first") and
// what it adds to the joining dialog. These tests change chapter-wide rows
// (waitlistAskFirst, waitlistHoldHours, wakingHoursStart, wakingHoursEnd), so
// they run alone, one at a time after the rest, and put every row back as they
// found it. The setting's page also holds other tickets' rows, so only the
// "Ask me first" row is checked here.
//
// What the tests expect that the design gives no exact accessible name for:
// - the setting is a checkbox named `Members can choose "Ask me first"` on
//   /settings/chapter/events, with its hint under it, saved by "Save changes";
// - the dialog's choice is a radio group named "When a spot opens" with the
//   radios "Move me in at once" and "Ask me first", each with its sentence.

needsDatabase();

const NAMES = [
  "waitlistAskFirst",
  "waitlistHoldHours",
  "wakingHoursStart",
  "wakingHoursEnd",
];
const SETTING = /^Members can choose .Ask me first.$/;
const visible = (l: Locator) => l.filter({ visible: true }).first();
const MAIN = (page: Page) => page.getByRole("main");

async function readRows() {
  const { rows } = await getDb().$client.query(
    "select name, value from chapter_settings where name = any($1)",
    [NAMES],
  );
  return rows as { name: string; value: string }[];
}
async function putBack(kept: { name: string; value: string }[]) {
  const { $client } = getDb();
  await $client.query("delete from chapter_settings where name = any($1)", [
    NAMES,
  ]);
  for (const row of kept) {
    await $client.query(
      "insert into chapter_settings (name, value) values ($1, $2)",
      [row.name, row.value],
    );
  }
}
async function setRows(values: Record<string, string>) {
  const { $client } = getDb();
  for (const [name, value] of Object.entries(values)) {
    await $client.query(
      "insert into chapter_settings (name, value) values ($1, $2) on conflict (name) do update set value = excluded.value",
      [name, value],
    );
  }
}

async function fullEventWith() {
  const t = randomUUID().replace(/-/g, "").slice(0, 8);
  const db = getDb();
  const actor = { memberId: await execMemberId() };
  const requirement = await createRequirement(db, actor, {
    name: `Service ${t}`,
    kind: "hours",
  });
  if (!requirement.ok) throw new Error(JSON.stringify(requirement));
  const made = await createEvent(db, actor, {
    title: `Asking ${t}`,
    starts: "2030-03-02T14:00",
    ends: "2030-03-02T16:00",
    attendanceLimit: 1,
    attendCredit: [{ requirementId: requirement.data.id, credit: "1h" }],
  });
  if (!made.ok) throw new Error(JSON.stringify(made));
  const holder = await makeMember({ lastName: `Holder${t}` });
  const r = await signUpForEvent(
    db,
    { memberId: holder.id },
    { id: made.data.id },
  );
  if (!r.ok) throw new Error(JSON.stringify(r));
  return { id: made.data.id as string, t };
}

test("Confirm an admin turns on Members can choose Ask me first from Chapter settings, Events, it is saved and shown on reload, and a member without Change chapter settings gets the no-permission state", async ({
  context,
  page,
}, testInfo) => {
  const kept = await readRows();
  try {
    await putBack(kept.filter((r) => r.name !== "waitlistAskFirst"));
    await signIn(context, SEEDED.admin);
    await page.goto("/settings/chapter/events");
    const box = MAIN(page).getByRole("checkbox", { name: SETTING });
    await expect(box).not.toBeChecked();
    await expect(
      MAIN(page).getByText(
        "Off: when a spot opens, the next person waiting gets it at once and is told. On: each member joining chooses, and anyone who chose Ask me first has 3 hours to take the spot, counting only 8 AM to 10 PM. In the last 3 hours before sign-ups close, everyone is moved in at once.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "events-settings-off");

    await box.check();
    await click(page.getByRole("button", { name: "Save changes" }));
    await expect(page.getByText("Saved.").first()).toBeVisible();
    await page.reload();
    await expect(
      MAIN(page).getByRole("checkbox", { name: SETTING }),
    ).toBeChecked();
    await shot(page, testInfo, "events-settings-on");

    const other = await context.browser()!.newContext();
    try {
      await signIn(other, SEEDED.plain);
      const p = await other.newPage();
      await p.goto("/settings/chapter/events");
      await expect(
        p.getByText(/don.t have permission|no permission/i).first(),
      ).toBeVisible();
      await expect(p.getByRole("checkbox", { name: SETTING })).toHaveCount(0);
    } finally {
      await other.close();
    }
  } finally {
    await putBack(kept);
  }
});

test("Confirm while the setting is on the joining dialog asks when a spot opens, starts on Move me in at once, and a member who picks Ask me first is saved as asking first and told how a spot comes", async ({
  browser,
}, testInfo) => {
  const kept = await readRows();
  const ev = await fullEventWith();
  const me = await makeMember({ lastName: `Asker${ev.t}`, signIn: true });
  const context = await browser.newContext();
  try {
    await setRows({
      waitlistAskFirst: "true",
      waitlistHoldHours: "3",
      wakingHoursStart: "08:00",
      wakingHoursEnd: "22:00",
    });
    await signIn(context, me.email);
    const page = await context.newPage();
    await page.goto(`/events/${ev.id}`);
    await click(visible(control(page, "Join waiting list")));
    const d = page.getByRole("dialog", { name: "Join waiting list" });
    await expect(d.getByText("You'd be 1st in line.")).toBeVisible();
    const group = d.getByRole("radiogroup", { name: "When a spot opens" });
    await expect(
      group.getByRole("radio", { name: /Move me in at once/ }),
    ).toBeChecked();
    await expect(
      group.getByText("You get the spot and a notification."),
    ).toBeVisible();
    await expect(
      group.getByText(
        "HQ holds the spot for you for 3 hours, counting only 8 AM to 10 PM. In the last 3 hours before sign-ups close, you're moved in at once.",
      ),
    ).toBeVisible();
    await shot(page, testInfo, "join-dialog-with-choice");

    await group.getByRole("radio", { name: /^Ask me first/ }).check();
    await click(d.getByRole("button", { name: "Join waiting list" }));
    await expect(page.getByText("You're 1st in line.").first()).toBeVisible();
    if (!isPhone(page)) {
      await expect(
        page.getByText("HQ asks you first when a spot opens.", { exact: true }),
      ).toBeVisible();
    }
    const [row] = await getDb()
      .select()
      .from(eventWaitlist)
      .where(eq(eventWaitlist.eventId, ev.id));
    expect(row).toMatchObject({ memberId: me.id, askFirst: true });
  } finally {
    await context.close();
    await putBack(kept);
  }
});

test("Confirm a hold length and waking hours an admin changed show in the dialog's words for the next member who joins", async ({
  browser,
}) => {
  const kept = await readRows();
  const ev = await fullEventWith();
  const me = await makeMember({ lastName: `Hours${ev.t}`, signIn: true });
  const context = await browser.newContext();
  try {
    await setRows({
      waitlistAskFirst: "true",
      waitlistHoldHours: "2",
      wakingHoursStart: "09:00",
      wakingHoursEnd: "17:00",
    });
    await signIn(context, me.email);
    const page = await context.newPage();
    await page.goto(`/events/${ev.id}`);
    await click(visible(control(page, "Join waiting list")));
    await expect(
      page
        .getByRole("dialog", { name: "Join waiting list" })
        .getByText(
          /HQ holds the spot for you for 2 hours, counting only 9 AM to 5 PM\./,
        ),
    ).toBeVisible();
  } finally {
    await context.close();
    await putBack(kept);
  }
});

test("Confirm the Ask me first row is off by default for a chapter that never saved it", async ({
  context,
  page,
}) => {
  const kept = await readRows();
  try {
    await putBack([]);
    await signIn(context, SEEDED.admin);
    await page.goto("/settings/chapter/events");
    await expect(
      MAIN(page).getByRole("checkbox", { name: SETTING }),
    ).not.toBeChecked();
  } finally {
    await putBack(kept);
  }
});
