// Feature switches page rows: the phone checkbox size, the changed row staying
// in view after a save, and the first-change entry in Logs. These change the
// switches' stored rows, which the whole chapter shares, so this file runs
// apart from all other specs.
import { FEATURES } from "../../server/features/list.ts";
import { expect } from "../support/test";
import {
  askToSave,
  auditCount,
  bulk,
  clearAudit,
  clearSwitch,
  confirmSave,
  labelOf,
  rowOf,
  saveButton,
  seedStates,
  signInSwitchAdmin,
  storedState,
  test,
} from "./feature-switches-page-helpers";
import { shot } from "./shell-helpers";
import { main, openLogs, searchBox } from "./system-logs-helpers";

const LIST = "/system/feature-switches";
const NOTIFICATIONS = labelOf("notifications");
/** The usual starting point: Audit log, Notifications and Members are Off. */
const startOff = () =>
  seedStates((name) =>
    ["audit-log", "notifications", "roster"].includes(name)
      ? "off"
      : "everyone",
  );

test(
  "Confirm a feature switch row's checkbox can be hit: at least 24 by 24 pixels",
  { tag: "@both" },
  async ({ page, context }, testInfo) => {
    await startOff();
    await signInSwitchAdmin(context);
    await page.goto(LIST);
    const boxes = page.getByRole("checkbox", { name: /^Select / });
    await expect(boxes.first()).toBeVisible();
    const sizes = await boxes.evaluateAll((all) =>
      all.map((el) => {
        const { width, height } = el.getBoundingClientRect();
        return { name: el.getAttribute("aria-label"), width, height };
      }),
    );
    expect(sizes.length).toBeGreaterThan(10);
    for (const s of sizes) {
      expect(s.width, `${s.name} is wide enough`).toBeGreaterThanOrEqual(24);
      expect(s.height, `${s.name} is tall enough`).toBeGreaterThanOrEqual(24);
    }
    await shot(page, testInfo, "switch-checkboxes");
  },
);

// On a phone this fails without the page scrolling the row back; on a computer
// the row stays in view either way, so there it holds the same result.
test(
  "Confirm after saving a change to a row that was scrolled to, the changed row is still in view",
  { tag: "@both" },
  async ({ page, context }, testInfo) => {
    await startOff();
    await signInSwitchAdmin(context);
    await page.goto(LIST);
    const lastRow = rowOf(page, FEATURES[FEATURES.length - 1]!.label);
    await lastRow.scrollIntoViewIfNeeded();
    await bulk(page, [FEATURES[FEATURES.length - 1]!.label], "Off");
    await askToSave(page);
    await confirmSave(page);
    await expect
      .poll(() => storedState(FEATURES[FEATURES.length - 1]!.name))
      .toBe("off");
    await expect(saveButton(page)).toHaveCount(0);
    // Let the page finish redrawing before looking at where it is scrolled.
    await page.evaluate(
      () =>
        new Promise<void>((done) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => requestAnimationFrame(() => done())),
          ),
        ),
    );
    await expect(lastRow).toBeInViewport({ ratio: 1 });
    await shot(page, testInfo, "saved-row-in-view");
  },
);

test(
  "Confirm the first change of a switch that is on by default says On for everyone to Off in Logs, never Off to Off",
  { tag: "@both" },
  async ({ page, context }, testInfo) => {
    test.setTimeout(60_000);
    await seedStates(() => "everyone");
    await clearSwitch("notifications");
    await clearAudit("notifications");
    await signInSwitchAdmin(context);
    await page.goto(LIST);
    await bulk(page, [NOTIFICATIONS], "Off");
    await askToSave(page);
    await confirmSave(page);
    await expect.poll(() => auditCount("notifications")).toBe(1);

    await openLogs(page, "all");
    await searchBox(page).fill(NOTIFICATIONS);
    const entry = main(page)
      .getByRole("row")
      .or(main(page).getByRole("listitem"))
      .filter({ hasText: NOTIFICATIONS })
      .filter({ hasText: "On for everyone → Off" });
    await expect(entry).toHaveCount(1);
    await expect(main(page).getByText("Off → Off")).toHaveCount(0);
    await shot(page, testInfo, "logs-first-change");
  },
);
