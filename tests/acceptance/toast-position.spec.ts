// Where a toast sits on phones and tablets: 8px above whatever is fixed to the
// bottom of the screen (a form's action bar, or the tab bar), with the page
// making room so its last control can scroll clear. Edit profile raises both
// toasts used here: a save that fails stays on the form, with its action bar,
// and a save that works lands on the profile, which has only the tab bar.
// Text being typed stays where it is when a toast comes up over it.
// The sizes are set here, so these run once, not once per project.
import type { Locator, Page } from "@playwright/test";
import { switchOn } from "../support/switches";
import { signIn } from "../support/auth";
import { expect, test } from "../support/test";
import { expectSaved, makeWriter, postField, titleField } from "./blog-helpers";
import { makeMember, tag } from "./roster-helpers";
import { click, needsDatabase } from "./shell-helpers";
import { expectCameUpOver, places, settle } from "./toast-still-helpers";

// A save can get past page.route while the service worker has the page, so
// the worker is blocked for the tests here that intercept saves.
test.use({ serviceWorkers: "block" });

needsDatabase();

test.beforeEach(({}, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "Sets its own screen sizes.");
});

const PHONE = { width: 390, height: 844 };
const TABLET = { width: 834, height: 1112 };
const FAILED =
  "Couldn't save your changes. Check your connection and try again.";

const saveButton = (page: Page) =>
  page.getByRole("button", { name: "Save changes" });
const toast = (page: Page, text: string) =>
  page.getByRole("listitem").filter({ hasText: text });

async function openEditProfile(
  page: Page,
  size: { width: number; height: number },
) {
  await page.setViewportSize(size);
  const me = await makeMember({ lastName: `Toast${tag()}`, signIn: true });
  await signIn(page.context(), me.email);
  await page.goto(`/members/${me.id}/edit`);
  await expect(saveButton(page)).toBeVisible();
  return me;
}

/** Saves with the request cut off, so the form stays and raises its error toast. */
async function failToSave(page: Page) {
  await page.route("**/*", (route) =>
    route.request().headers()["next-action"] ? route.abort() : route.fallback(),
  );
  await click(saveButton(page));
  await expect(toast(page, FAILED)).toBeVisible();
}

/** The top edge of the fixed bar that holds Save changes. */
const actionBarTop = (page: Page) =>
  saveButton(page).evaluate((button) => {
    let el: Element | null = button;
    while (el && getComputedStyle(el).position !== "fixed")
      el = el.parentElement;
    if (!el) throw new Error("Save changes is not in a fixed bar.");
    return el.getBoundingClientRect().top;
  });

/** Polls, because the toast slides into place. */
async function expectEightAbove(shown: Locator, top: () => Promise<number>) {
  await expect
    .poll(async () => {
      const box = (await shown.boundingBox())!;
      return Math.round((await top()) - (box.y + box.height));
    })
    .toBe(8);
}

for (const [device, size] of [
  ["phone", PHONE],
  ["tablet", TABLET],
] as const) {
  test(`Confirm on a ${device} a toast sits 8px above a form's action bar and covers none of its buttons`, async ({
    page,
  }, testInfo) => {
    await openEditProfile(page, size);
    await failToSave(page);
    await expectEightAbove(toast(page, FAILED), () => actionBarTop(page));
    await page.screenshot({
      path: testInfo.outputPath(`toast-above-action-bar-${device}.png`),
    });
  });

  test(`Confirm on a ${device} the page makes room while a toast shows, so its last control scrolls fully above the toast`, async ({
    page,
  }, testInfo) => {
    await openEditProfile(page, size);
    const pageHeight = () =>
      page.evaluate(() => document.documentElement.scrollHeight);
    const before = await pageHeight();
    await failToSave(page);
    const shown = toast(page, FAILED);
    const height = (await shown.boundingBox())!.height;
    await expect
      .poll(async () => Math.round((await pageHeight()) - before))
      .toBe(Math.round(height + 8));

    await page.evaluate(() =>
      window.scrollTo(0, document.documentElement.scrollHeight),
    );
    // The form's last control outside the fixed bar.
    const lastBottom = await page.getByRole("main").evaluate((main) => {
      const last = [...main.querySelectorAll("input, select, textarea, button")]
        .filter((el) => el.getClientRects().length > 0)
        .filter((el) => {
          for (let e: Element | null = el; e; e = e.parentElement)
            if (getComputedStyle(e).position === "fixed") return false;
          return true;
        })
        .at(-1)!;
      return last.getBoundingClientRect().bottom;
    });
    expect(lastBottom).toBeLessThanOrEqual((await shown.boundingBox())!.y);
    await page.screenshot({
      path: testInfo.outputPath(`toast-page-makes-room-${device}.png`),
    });
  });
}

test("Confirm on a phone a toast on a page with only the tab bar sits 8px above the tab bar", async ({
  page,
}, testInfo) => {
  const me = await openEditProfile(page, PHONE);
  await page.getByLabel("Preferred first name").fill("Sam");
  await click(saveButton(page));
  await expect(page).toHaveURL(new RegExp(`/members/${me.id}$`));
  await expect(saveButton(page)).toHaveCount(0);
  const tabBar = page.getByRole("navigation", { name: "Main pages" });
  await expectEightAbove(
    toast(page, "Saved."),
    async () => (await tabBar.boundingBox())!.y,
  );
  await page.screenshot({
    path: testInfo.outputPath("toast-above-tab-bar.png"),
  });
});

test("Confirm on a phone a toast that comes up over a long post being typed leaves the page where it was", async ({
  context,
  page,
}) => {
  test.skip(!switchOn("blog"), "The blog is switched off in this run.");
  await page.setViewportSize({ width: PHONE.width, height: 540 });
  const writer = await makeWriter();
  await signIn(context, writer.email);
  await page.goto("/blog/new");
  await titleField(page).fill(`Beach cleanup ${tag()}`);
  const post = postField(page);
  await post.fill("We picked up litter at Mission Bay.\n".repeat(40));
  await expectSaved(page);
  // The post's box starts a little way under the app bar and runs past the
  // bottom of the screen.
  const appBar = (await page.getByRole("banner").boundingBox())!;
  await post.evaluate(
    (el, to) =>
      window.scrollBy({
        top: el.getBoundingClientRect().top - to,
        behavior: "instant",
      }),
    appBar.y + appBar.height + 100,
  );
  await post.evaluate((el: HTMLElement) => el.focus({ preventScroll: true }));
  const start = (await post.boundingBox())!;
  const before = await places(page, [post]);

  // A file that isn't a picture is refused in a toast, and choosing it leaves
  // the focus in the post.
  await page.locator('input[type="file"][accept="image/*"]').setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("not a picture"),
  });
  const shown = page.locator("[data-sonner-toast]");
  await expect(shown).toBeVisible();
  await settle(page, shown);

  await expect(post).toBeFocused();
  await expectCameUpOver(shown, start);
  // More of the post than fits between the app bar and the toast.
  expect(start.height).toBeGreaterThan(
    (await shown.boundingBox())!.y - (appBar.y + appBar.height),
  );
  expect(await places(page, [post])).toEqual(before);
});
