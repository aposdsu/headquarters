import type { Page } from "@playwright/test";
import { keepForms } from "../../lib/kept-forms.ts";
import { expect, test } from "../support/test";
import { expectHydrated } from "./people-import-helpers";
import { click, isPhone } from "./shell-helpers";

// After signing in again, what was changed in a list that isn't ready yet is
// put back when it is, unless the member has done something in the form first.
// The page has to hear them do it. Its example has a list that's ready when the
// test says so, and a Save button outside its form.
//
// The page also looks again on its own every 250 ms, which would put the list
// back however it listens, so the clock is held once it has seen the form.

const PATH = "/test/components/signed-out";
/** How long the page goes on looking by itself. */
const LOOKS_FOR_MS = 10_000;

/** Alpha and Bravo are saved; the member took Bravo off. */
function keptCopy() {
  let kept: [key: string, value: string] | undefined;
  keepForms(
    {
      length: 0,
      key: () => null,
      getItem: () => null,
      removeItem: () => {},
      setItem: (key, value) => void (kept = [key, value]),
    },
    PATH,
    "example",
    [
      {
        id: "page|late-list||0",
        opened: null,
        fields: [
          {
            name: "List",
            value: {
              rows: [{ key: "Alpha" }],
              saved: [{ key: "Alpha" }, { key: "Bravo" }],
            },
          },
        ],
      },
    ],
  );
  return kept!;
}

type Probe = { lookedAt?: number; cancelled?: boolean };

const rows = (page: Page) =>
  page.getByRole("list", { name: "List" }).getByRole("listitem");

/** Opens the page as it is after signing in, with the clock then held. */
async function openRestored(page: Page) {
  await page.clock.install();
  await page.addInitScript(
    ([path, key, value]) => {
      if (window.location.pathname !== path) return;
      window.sessionStorage.setItem(key!, value!);
      // Says when the page first read the form's fields to type them back.
      const all = Element.prototype.querySelectorAll;
      Element.prototype.querySelectorAll = function (
        this: Element,
        selector: string,
      ) {
        if (this.id === "late-list" && selector.includes("data-kept-control")) {
          (window as unknown as Probe).lookedAt ??= Date.now();
        }
        return all.call(this, selector);
      } as typeof all;
    },
    [PATH, ...keptCopy()],
  );
  await page.goto(PATH);
  await expectHydrated(page.getByRole("button", { name: "Save" }));
  await expect
    .poll(
      () => page.evaluate(() => (window as unknown as Probe).lookedAt ?? 0),
      { message: "the page has looked at the form" },
    )
    .toBeGreaterThan(0);
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
  await expect(rows(page)).toHaveText(["Alpha", "Bravo"]);
}

/** Makes the list ready, and waits until it can be typed back into. */
async function makeListReady(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event("list-ready")));
  await expect(page.getByRole("list", { name: "List" })).toHaveAttribute(
    "data-kept-control",
    "",
  );
}

test("Confirm Save outside the form sends a list put back late, when it's pressed before the page has looked again", async ({
  page,
}) => {
  test.skip(isPhone(page), "the same at both widths");
  await openRestored(page);
  try {
    await makeListReady(page);
    // Nothing has put it back yet: only hearing the save can.
    await expect(rows(page)).toHaveText(["Alpha", "Bravo"]);
    await click(page.getByRole("button", { name: "Save" }));
    await expect(page.getByRole("status")).toHaveText("Alpha");
  } finally {
    // The accessibility check at the end needs the clock going.
    await page.clock.resume();
  }
});

test("Confirm a finger scrolling over the form before its list is ready still gets the list put back", async ({
  page,
}) => {
  test.skip(!isPhone(page), "a touch scroll");
  await openRestored(page);
  try {
    const from = { x: 195, y: 600 };
    expect(
      await page.evaluate(({ x, y }) => {
        window.addEventListener("pointercancel", () => {
          (window as unknown as Probe).cancelled = true;
        });
        return document.elementFromPoint(x, y)?.closest("form")?.id;
      }, from),
      "the finger starts inside the form",
    ).toBe("late-list");

    const touch = await page.context().newCDPSession(page);
    const send = (type: "touchStart" | "touchMove" | "touchEnd", y?: number) =>
      touch.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: y === undefined ? [] : [{ x: from.x, y }],
      });
    await send("touchStart", from.y);
    for (let y = from.y - 50; y >= from.y - 350; y -= 50) {
      await send("touchMove", y);
    }
    await send("touchEnd");
    // The browser took the touch for scrolling.
    await expect
      .poll(() =>
        page.evaluate(() => ({
          cancelled: (window as unknown as Probe).cancelled ?? false,
          scrolled: window.scrollY > 0,
        })),
      )
      .toEqual({ cancelled: true, scrolled: true });

    await makeListReady(page);
    expect(
      await page.evaluate(
        () => Date.now() - (window as unknown as Probe).lookedAt!,
      ),
      "the page is still looking",
    ).toBeLessThan(LOOKS_FOR_MS - 500);
    await page.clock.runFor(300);
    await expect(rows(page)).toHaveText(["Alpha"]);
  } finally {
    await page.clock.resume();
  }
});
