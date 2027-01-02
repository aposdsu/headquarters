import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { blogCategories } from "../../server/db/schema.ts";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { button, fromMore, makePublisher, seedPost } from "./blog-helpers";
import { officer } from "./closing-helpers";
import {
  dialog,
  newGroup,
  openGroupDetails,
  sweep,
} from "./groups-page-helpers";
import { savedReport } from "./report-builder-helpers";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";

// Every delete or remove confirmation follows the Button group's `equal` rule:
// on a phone the red action and plain-text Cancel share one line at equal
// widths; on desktop both are at natural widths, right-aligned, Cancel first.
// Run one at a time because the blog categories are one list for the whole
// chapter.

needsDatabase();

const tag = () => randomUUID().replace(/-/g, "").slice(0, 8);

async function box(target: Locator) {
  await expect(target).toBeVisible();
  let last = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify(await target.boundingBox());
      const same = now === last;
      last = now;
      return same;
    })
    .toBe(true);
  return (await target.boundingBox())!;
}

const isRed = (c: string) => {
  const [r = 0, g = 0, b = 0] = (c.match(/[\d.]+/g) ?? []).map(Number);
  return r > g + 40 && r > b + 40;
};

async function expectDeleteRow(
  page: Page,
  confirm: Locator,
  action: Locator,
  cancel: Locator,
) {
  const [d, a, c] = [await box(confirm), await box(action), await box(cancel)];
  expect(Math.abs(a.y - c.y), "one line").toBeLessThanOrEqual(2);
  const look = await action.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      background: s.backgroundColor,
      color: s.color,
      border: s.borderColor,
    };
  });
  expect(
    isRed(look.background) || isRed(look.color) || isRed(look.border),
    `the delete button is red (${JSON.stringify(look)})`,
  ).toBe(true);
  const cancelLook = await cancel.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      border: parseFloat(s.borderTopWidth) || 0,
      background: s.backgroundColor,
    };
  });
  expect(cancelLook.border, "Cancel is plain text, no border").toBe(0);
  if (isPhone(page)) {
    expect(Math.abs(a.width - c.width), "equal widths").toBeLessThanOrEqual(2);
    expect(a.width, "each takes about half the row").toBeGreaterThan(
      d.width * 0.3,
    );
  } else {
    expect(c.x, "Cancel first").toBeLessThan(a.x);
    expect(a.width, "natural width").toBeLessThan(d.width / 2);
    expect(c.width, "natural width").toBeLessThan(d.width / 2);
    expect(d.x + d.width - (a.x + a.width), "right-aligned").toBeLessThan(40);
  }
}

test(
  "Confirm deleting a saved report has its red Delete report and plain-text Cancel at equal widths on one line on a phone, and at natural widths right-aligned on desktop",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const t = tag();
    const saver = await officer(`Eq${t}`, "view-reports");
    await savedReport(saver, { name: `Equal ${t}`, search: `Eq${t}` });
    await signIn(context, saver.email);
    await page.goto("/reports/custom");
    await click(
      page.getByRole("button", { name: `More for Equal ${t}`, exact: true }),
    );
    await click(page.getByRole("menuitem", { name: /^Delete/ }));
    const confirm = dialog(page);
    await expectDeleteRow(
      page,
      confirm,
      confirm.getByRole("button", { name: "Delete report", exact: true }),
      confirm.getByRole("button", { name: "Cancel", exact: true }),
    );
    await shot(page, testInfo, "delete-saved-report-buttons");
  },
);

test(
  "Confirm deleting a blog category has its red Delete category and plain-text Cancel at equal widths on one line on a phone, and at natural widths right-aligned on desktop",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const t = tag().slice(0, 5);
    const publisher = await makePublisher();
    const [made] = await getDb()
      .insert(blogCategories)
      .values({ name: `Eq ${t}`, sortOrder: 9000 })
      .returning();
    try {
      await seedPost(publisher, `Uses ${t}`, "published", {
        categoryIds: [made!.id],
      });
      await signIn(context, publisher.email);
      await page.goto("/settings/chapter/blog");
      await click(button(page, `More for Eq ${t}`));
      await click(page.getByRole("menuitem", { name: "Delete…" }));
      const confirm = dialog(page);
      await expectDeleteRow(
        page,
        confirm,
        confirm.getByRole("button", { name: "Delete category", exact: true }),
        confirm.getByRole("button", { name: "Cancel", exact: true }),
      );
      await shot(page, testInfo, "delete-category-buttons");
    } finally {
      await getDb()
        .delete(blogCategories)
        .where(eq(blogCategories.id, made!.id));
    }
  },
);

test(
  "Confirm deleting a group has its red Delete and plain-text Cancel at equal widths on one line on a phone, and at natural widths right-aligned on desktop",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const t = tag();
    const name = `Equal ${t}`;
    const id = await newGroup(name);
    try {
      await signIn(context, SEEDED.admin);
      const pane = await openGroupDetails(page, id, name);
      await click(pane.getByRole("button", { name: "Delete group" }));
      const confirm = dialog(page);
      await expect(confirm).toContainText(`Delete ${name}?`);
      await expectDeleteRow(
        page,
        confirm,
        confirm.getByRole("button", { name: "Delete", exact: true }),
        confirm.getByRole("button", { name: "Cancel", exact: true }),
      );
      await shot(page, testInfo, "delete-group-buttons");
    } finally {
      await sweep(t);
    }
  },
);

test(
  "Confirm deleting a blog post has its red Delete post and plain-text Cancel at equal widths on one line on a phone, and at natural widths right-aligned on desktop",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const publisher = await makePublisher();
    const id = await seedPost(publisher, `Equal ${tag()}`, "published");
    await signIn(context, publisher.email);
    await page.goto(`/blog/${id}`);
    await fromMore(page, "Delete…");
    const confirm = page.getByRole("alertdialog").or(dialog(page));
    await expectDeleteRow(
      page,
      confirm,
      confirm.getByRole("button", { name: "Delete post", exact: true }),
      confirm.getByRole("button", { name: "Cancel", exact: true }),
    );
    await shot(page, testInfo, "delete-post-buttons");
  },
);

test(
  "Confirm deleting a blog draft has its red Delete draft and plain-text Cancel at equal widths on one line on a phone, and at natural widths right-aligned on desktop",
  { tag: "@both" },
  async ({ context, page }, testInfo) => {
    const author = await makePublisher();
    const id = await seedPost(author, `Equal ${tag()}`, "draft");
    await signIn(context, author.email);
    await page.goto(`/blog/${id}/edit`);
    await click(button(page, "Delete draft…"));
    const confirm = page.getByRole("alertdialog").or(dialog(page));
    await expectDeleteRow(
      page,
      confirm,
      confirm.getByRole("button", { name: "Delete draft", exact: true }),
      confirm.getByRole("button", { name: "Cancel", exact: true }),
    );
    await shot(page, testInfo, "delete-draft-buttons");
  },
);

test(
  "Confirm deleting a chat message has its red Delete message and plain-text Cancel at equal widths on one line on a phone, and at natural widths right-aligned on desktop",
  { tag: "@both" },
  async ({ page }, testInfo) => {
    await page.goto("/test/components/messages?chat=jl");
    const words = `Meet at five ${tag()}`;
    await page
      .getByRole("textbox", { name: "Message Jordan Lee", exact: true })
      .fill(words);
    await click(page.getByRole("button", { name: "Send", exact: true }));
    const said = page.getByRole("log").getByText(words, { exact: true });
    await expect(said).toBeVisible();
    await expect(page.getByText("Sending…")).toHaveCount(0);
    const menu = page.getByRole("menuitem", { name: "Delete", exact: true });
    if (isPhone(page)) {
      const at = (await said.boundingBox())!;
      const touches = await page.context().newCDPSession(page);
      await touches.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: at.x + 12, y: at.y + at.height / 2 }],
      });
      await expect(menu).toBeVisible();
      await touches.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
      await touches.detach();
    } else {
      await said.click({ button: "right" });
    }
    await click(menu);
    const confirm = page.getByRole("dialog");
    await expect(confirm).toContainText("Delete this message?");
    await expectDeleteRow(
      page,
      confirm,
      confirm.getByRole("button", { name: "Delete message", exact: true }),
      confirm.getByRole("button", { name: "Cancel", exact: true }),
    );
    await shot(page, testInfo, "delete-message-buttons");
  },
);
