import { getDb } from "../../server/db/index.ts";
import { expect } from "../support/test";
import { asSystemAdmin, neonReads, setNeon, test } from "./system-page-helpers";
import { isPhone, shot } from "./shell-helpers";
import {
  NO_KEY_SERVICE,
  NO_NUMBERS_SERVICE,
  SERVICES,
  lineOf,
  messageWithLink,
  requestsThatChange,
  resetServices,
  serviceReads,
  setService,
} from "./system-services-helpers";
import type { Page } from "@playwright/test";

// The system admin's Services pages: /system/services and /system/services/<slug>.
// Every service the app reads is faked (system-services-helpers.ts: Neon by
// fake-neon-server.ts, the rest by fake-services-server.ts). A service read in the
// last 30 seconds isn't read again by the app, whoever asked, so these tests run
// alone, each setting what the services answer and putting them back.
//
// Assumptions the build must meet:
// - "Refresh" is a button on both pages; "Checking now." is where the time goes
//   while a service is being read, with its last numbers still shown.
// - A service that answers is "Working", one whose status page reports an incident
//   is "Problem", one that didn't answer is "Didn't answer".
// - Neon's usage reads "71.3 of 100 hours" for 71.3 compute hours.
// - On a service's page the two columns are headed "Usage" and "Details", and the
//   details name "If it's down", "Account", "Also has access", "Source".

async function refresh(page: Page) {
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.getByText("Checking now.")).toHaveCount(0);
}

async function putBack() {
  await setNeon({ hours: 10, transferBytes: 0, periodDaysAgo: 10, mode: "ok" });
  await resetServices();
}

test("Confirm the Services table lists every service in the order the ones that stop the app come first, with status, usage, latest activity, time and account", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.skip(isPhone(page), "The table is for a computer; phones have boxes");
  try {
    await asSystemAdmin(page, async () => {
      await page.goto("/system/services");
      await expect(
        page.getByRole("heading", { name: "Services", level: 1 }),
      ).toBeVisible();
      await refresh(page);
      for (const h of [
        "Service",
        "Status",
        "Usage",
        "Latest activity",
        "Time",
        "Account",
      ])
        await expect(
          page.getByRole("columnheader", { name: h, exact: true }),
        ).toBeVisible();
      const rows = page
        .getByRole("row")
        .filter({ has: page.getByRole("link") });
      await expect(rows).toHaveCount(SERVICES.length);
      for (const [i, s] of SERVICES.entries())
        await expect(rows.nth(i)).toContainText(s.name);
      await expect(lineOf(page, /Neon/)).toContainText("Working");
      await shot(page, testInfo, "services-table");
    });
  } finally {
    await putBack();
  }
});

test("Confirm the Services page shows boxes of rows on a phone, with a label only on a service that has trouble", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.skip(!isPhone(page), "Boxes are for tablets and phones");
  try {
    await setNeon({ mode: "500" });
    await asSystemAdmin(page, async () => {
      await page.goto("/system/services");
      await refresh(page);
      await expect(page.getByRole("table")).toHaveCount(0);
      for (const h of [
        "Running the app",
        "Domain, files and messages",
        "Google",
        "Code and errors",
      ])
        await expect(page.getByRole("heading", { name: h })).toBeVisible();
      let previous = -1;
      for (const s of SERVICES) {
        const box = await lineOf(page, s.name).boundingBox();
        expect(box, String(s.name)).not.toBeNull();
        expect(box!.y).toBeGreaterThan(previous);
        previous = box!.y;
      }
      await expect(lineOf(page, /Neon/)).toContainText("Didn't answer");
      await expect(lineOf(page, /Vercel/)).not.toContainText("Working");
      await shot(page, testInfo, "services-boxes");
    });
  } finally {
    await putBack();
  }
});

test("Confirm each service says Working, Problem or Didn't answer", async ({
  page,
  shared,
}) => {
  void shared;
  try {
    await setService("cloudflare", "problem");
    await setNeon({ mode: "500" });
    await asSystemAdmin(page, async () => {
      await page.goto("/system/services");
      await refresh(page);
      await expect(lineOf(page, /Cloudflare/)).toContainText("Problem");
      await expect(lineOf(page, /Neon/)).toContainText("Didn't answer");
      if (!isPhone(page))
        await expect(lineOf(page, /GitHub/)).toContainText("Working");
    });
  } finally {
    await putBack();
  }
});

async function recordNeonAccount(account: string, others = "") {
  const db = getDb().$client;
  const { rows } = await db.query(
    "select account, others from service_accounts where service = 'neon'",
  );
  await db.query("delete from service_accounts where service = 'neon'");
  await db.query(
    "insert into service_accounts (service, account, others) values ('neon', $1, $2)",
    [account, others],
  );
  return async () => {
    await db.query("delete from service_accounts where service = 'neon'");
    if (rows[0])
      await db.query(
        "insert into service_accounts (service, account, others) values ('neon', $1, $2)",
        [rows[0].account, rows[0].others],
      );
  };
}

test("Confirm a service's page shows its numbers against their limits, what it did lately, what stops without it, its account and who else has access, and links to its dashboard, status page and guide", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.skip(isPhone(page), "Two columns on a computer");
  const restoreAccount = await recordNeonAccount(
    `ops-${Date.now()}@example.test`,
  );
  try {
    await setNeon({ hours: 71.3 });
    await asSystemAdmin(page, async () => {
      await page.goto("/system/services/neon");
      await refresh(page);
      await expect(
        page.getByRole("heading", { name: /Neon/, level: 1 }),
      ).toBeVisible();
      await expect(
        page.getByRole("link", { name: "Services" }).first(),
      ).toBeVisible();
      await expect(page.getByRole("heading", { name: "Usage" })).toBeVisible();
      await expect(page.getByText("71.3 of 100 hours")).toBeVisible();
      await expect(page.getByRole("meter").first()).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Operations" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Details" }),
      ).toBeVisible();
      for (const t of ["If it's down", "Account", "Also has access", "Source"])
        await expect(page.getByText(t).first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Edit" })).toBeVisible();
      for (const l of ["Dashboard", "Status page", "Guide"]) {
        const a = page.getByRole("link", { name: l, exact: true });
        await expect(a).toBeVisible();
        await expect(a).toHaveAttribute("target", "_blank");
      }
      await shot(page, testInfo, "service-page");
    });
  } finally {
    await restoreAccount();
    await putBack();
  }
});

test("Confirm the domain's page shows when it's paid until and whether it renews by itself", async ({
  page,
  shared,
}) => {
  void shared;
  test.skip(isPhone(page), "Two columns on a computer");
  await asSystemAdmin(page, async () => {
    await page.goto("/system/services/domain");
    await expect(page.getByText(/paid until/i)).toBeVisible();
    await expect(page.getByText(/2027/).first()).toBeVisible();
    await expect(page.getByText("Renews by itself")).toBeVisible();
    await expect(page.getByText("On", { exact: true }).first()).toBeVisible();
  });
});

test("Confirm a service that doesn't answer says so, with Try again, while the others still show", async ({
  page,
  shared,
}) => {
  void shared;
  try {
    await setNeon({ mode: "500" });
    await asSystemAdmin(page, async () => {
      await page.goto("/system/services/neon");
      await refresh(page);
      await expect(
        page.getByText(
          "Neon didn't answer. The rest of this page still works.",
        ),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Try again" }),
      ).toBeVisible();
      await expect(
        page.getByRole("heading", { name: "Details" }),
      ).toBeVisible();

      await setNeon({ mode: "ok", hours: 42 });
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByText(/didn't answer/)).toHaveCount(0);
      await expect(page.getByText("42 of 100 hours")).toBeVisible();

      await setNeon({ mode: "500" });
      await page.goto("/system/services");
      await refresh(page);
      await expect(lineOf(page, /Neon/)).toContainText("Didn't answer");
      await expect(lineOf(page, /GitHub/)).not.toContainText("Didn't answer");
      await expect(lineOf(page, /Vercel/)).not.toContainText("Didn't answer");
    });
  } finally {
    await putBack();
  }
});

test("Confirm a service that reports a problem says so on its page, with a link to its status page", async ({
  page,
  shared,
}) => {
  void shared;
  try {
    await setService("cloudflare", "problem");
    await asSystemAdmin(page, async () => {
      await page.goto("/system/services/cloudflare");
      await refresh(page);
      await expect(
        messageWithLink(page, "Cloudflare reports a problem.", /Status page/),
      ).toBeVisible();
    });
  } finally {
    await putBack();
  }
});

test("Confirm a service with no key set says so on its page and links to the guide", async ({
  page,
  shared,
}) => {
  void shared;
  await asSystemAdmin(page, async () => {
    await page.goto(`/system/services/${NO_KEY_SERVICE}`);
    await expect(
      messageWithLink(
        page,
        /The app has no key to read .+ yet\./,
        /Guide|guide/,
      ),
    ).toBeVisible();
  });
});

test("Confirm a service with no numbers the app can read says so on its page and links to its dashboard", async ({
  page,
  shared,
}) => {
  void shared;
  await asSystemAdmin(page, async () => {
    await page.goto(`/system/services/${NO_NUMBERS_SERVICE}`);
    await expect(
      messageWithLink(
        page,
        "This service has no numbers the app can read. Its dashboard has more.",
        /Dashboard|dashboard/,
      ),
    ).toBeVisible();
  });
});

test("Confirm PostHog's page has people a day for 13 days and the most opened pages for 7 days, counts only, and never says who", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  await asSystemAdmin(page, async () => {
    await page.goto("/system/services/posthog");
    await refresh(page);
    await expect(
      page.getByRole("heading", { name: "People a day" }),
    ).toBeVisible();
    await expect(
      page.getByRole("list", { name: "People a day" }).getByRole("listitem"),
    ).toHaveCount(13);
    await expect(
      page.getByRole("heading", { name: "Most opened pages, last 7 days" }),
    ).toBeVisible();
    await expect(
      page
        .getByRole("list", { name: /Most opened pages/ })
        .getByRole("listitem")
        .first(),
    ).toBeVisible();
    const text = await page.locator("main").innerText();
    expect(text).not.toContain("leak@example.test");
    expect(text).not.toMatch(/@[a-z0-9-]+\.[a-z]{2,}/i);
    await shot(page, testInfo, "posthog-counts-only");
  });
});

test("Confirm opening Services reads each service again by itself, shows the last numbers with Checking now. until the new ones arrive, and a visit within 30 seconds doesn't ask again", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(180_000);
  try {
    await setNeon({ hours: 71.3 });
    await asSystemAdmin(page, async () => {
      await page.goto("/system/services");
      await refresh(page);
      await expect(page.getByText("71.3 of 100 hours")).toBeVisible();

      // Just read: leaving and coming back doesn't ask again.
      const before = await neonReads();
      await page.goto("/system");
      await page.goto("/system/services");
      await expect(page.getByText("71.3 of 100 hours")).toBeVisible();
      expect(await neonReads()).toBe(before);

      // Once 30 seconds have passed a visit asks again, and shows the last
      // numbers with "Checking now." while Neon hasn't answered.
      await setNeon({ mode: "hang", hours: 80 });
      await expect(async () => {
        await page.goto("/system/services");
        await expect(page.getByText("Checking now.")).toBeVisible({
          timeout: 3_000,
        });
      }).toPass({ timeout: 60_000, intervals: [2_000] });
      await expect(page.getByText("71.3 of 100 hours")).toBeVisible();

      await setNeon({ mode: "ok" });
      await page.goto("/system/services");
      await expect(page.getByText("Checking now.")).toHaveCount(0, {
        timeout: 30_000,
      });
      await expect(page.getByText("80 of 100 hours")).toBeVisible();
    });
  } finally {
    await putBack();
  }
});

test("Confirm Refresh asks again even when a service was read a moment ago, and nothing is read on a timer", async ({
  page,
  shared,
}) => {
  void shared;
  try {
    await page.clock.install();
    await asSystemAdmin(page, async () => {
      await page.goto("/system/services");
      await refresh(page);
      const before = await neonReads();

      await page.clock.runFor(10 * 60_000);
      await page.waitForLoadState("load");
      expect(await neonReads(), "left open, nothing is read").toBe(before);

      await refresh(page);
      expect(await neonReads()).toBe(before + 1);
    });
  } finally {
    await putBack();
  }
});

test("Confirm coming back to the page after more than a minute away reads its services again", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(180_000);
  try {
    await page.clock.install();
    await asSystemAdmin(page, async () => {
      await page.goto("/system/services");
      await refresh(page);
      const before = await neonReads();
      await expect(async () => {
        await page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", {
            value: "hidden",
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
        });
        await page.clock.fastForward(61_000);
        await page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", {
            value: "visible",
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
        });
        expect(await neonReads()).toBeGreaterThan(before);
      }).toPass({ timeout: 90_000, intervals: [3_000] });
    });
  } finally {
    await putBack();
  }
});

test("Confirm a page reads only the services it shows, and never makes a request that changes anything at a service", async ({
  page,
  shared,
}) => {
  void shared;
  try {
    await asSystemAdmin(page, async () => {
      await page.goto("/system/services");
      await refresh(page);
      expect(await requestsThatChange()).toBe(0);

      const vercel = await serviceReads("vercel");
      const neon = await neonReads();
      await page.goto("/system/services/neon");
      await refresh(page);
      expect(await neonReads()).toBeGreaterThan(neon);
      expect(await serviceReads("vercel")).toBe(vercel);
      expect(await requestsThatChange()).toBe(0);
    });
  } finally {
    await putBack();
  }
});

test("Confirm editing a service's account saves it and records the change in the log without a password", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  test.skip(isPhone(page), "The same sheet and form at any width");
  const account = `ops-${Date.now()}@example.test`;
  const others = `second-${Date.now()}@example.test`;
  const startedAt = new Date();
  const restoreAccount = await recordNeonAccount(
    `first-${Date.now()}@example.test`,
  );
  await asSystemAdmin(page, async (admin) => {
    await page.goto("/system/services/neon");
    await page.getByRole("button", { name: "Edit" }).click();
    const form = page.getByRole("dialog", { name: /Account for Neon/ });
    await expect(form).toBeVisible();
    await expect(form.locator("input[type=password]")).toHaveCount(0);
    const was = {
      account: await form.getByLabel("Account").inputValue(),
      others: await form.getByLabel("Others with access").inputValue(),
    };
    try {
      await form.getByLabel("Account").fill(account);
      await form.getByLabel("Others with access").fill(others);
      await shot(page, testInfo, "edit-account");
      await form.getByRole("button", { name: "Save" }).click();
      await expect(form).toBeHidden();
      await expect(page.getByText(account)).toBeVisible();

      await page.reload();
      await expect(page.getByText(account)).toBeVisible();
      await expect(page.getByText(others)).toBeVisible();

      const { rows } = await getDb().$client.query(
        `select actor_kind, summary, record_name, action from audit_log
         where at >= $1 and summary ilike '%Neon%'`,
        [startedAt],
      );
      expect(rows.length).toBeGreaterThan(0);
      expect(rows[0].actor_kind).toBe("system-admin");
      expect(JSON.stringify(rows)).not.toMatch(/password/i);
      void admin;
    } finally {
      await page.getByRole("button", { name: "Edit" }).click();
      const again = page.getByRole("dialog", { name: /Account for Neon/ });
      await again.getByLabel("Account").fill(was.account);
      await again.getByLabel("Others with access").fill(was.others);
      await again.getByRole("button", { name: "Save" }).click();
      await expect(again).toBeHidden();
      await restoreAccount();
    }
  });
});

test("Confirm a service with no account recorded says Not recorded on its page and in the list, and Add account records it", async ({
  page,
  shared,
}, testInfo) => {
  void shared;
  const account = `ops-${Date.now()}@example.test`;
  const db = getDb().$client;
  const { rows: was } = await db.query(
    "select account, others from service_accounts where service = 'neon'",
  );
  try {
    await db.query("delete from service_accounts where service = 'neon'");
    await asSystemAdmin(page, async () => {
      await page.goto("/system/services");
      await refresh(page);
      if (isPhone(page))
        await expect(lineOf(page, /Neon/)).toContainText(
          "Account not recorded",
        );
      else await expect(lineOf(page, /Neon/)).toContainText("Not recorded");

      await page.goto("/system/services/neon");
      await expect(page.getByText("Not recorded").first()).toBeVisible();
      await expect(page.getByRole("button", { name: "Edit" })).toHaveCount(0);
      await shot(page, testInfo, "account-not-recorded");
      await page.getByRole("button", { name: "Add account" }).click();
      const form = page.getByRole("dialog", { name: /Account for Neon/ });
      await expect(form).toBeVisible();
      await form.getByLabel("Account").fill(account);
      await form.getByRole("button", { name: "Save" }).click();
      await expect(page.getByText("Account saved.")).toBeVisible();
      await expect(form).toBeHidden();
      await expect(page.getByText(account)).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Add account" }),
      ).toHaveCount(0);
      await expect(page.getByRole("button", { name: "Edit" })).toBeVisible();

      await page.goto("/system/services");
      await refresh(page);
      await expect(lineOf(page, /Neon/)).not.toContainText("not recorded");
    });
  } finally {
    await db.query("delete from service_accounts where service = 'neon'");
    if (was[0])
      await db.query(
        "insert into service_accounts (service, account, others) values ('neon', $1, $2)",
        [was[0].account, was[0].others],
      );
    await putBack();
  }
});

// A service's own page follows the same rules as Services: it reads that service
// when it's opened and when someone comes back after more than a minute, shows
// the last numbers with "Checking now." until the new ones arrive, and reads
// nothing on a timer.

test("Confirm opening a service's page reads that service again by itself and shows the last numbers with Checking now. until the new ones arrive", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(180_000);
  try {
    await setNeon({ hours: 71.3 });
    await asSystemAdmin(page, async () => {
      await page.goto("/system/services/neon");
      await refresh(page);
      await expect(page.getByText("71.3 of 100 hours")).toBeVisible();

      await setNeon({ mode: "hang", hours: 80 });
      const before = await neonReads();
      await expect(async () => {
        await page.goto("/system");
        await page.goto("/system/services/neon");
        await expect(page.getByText("Checking now.")).toBeVisible({
          timeout: 3_000,
        });
      }).toPass({ timeout: 60_000, intervals: [2_000] });
      expect(await neonReads()).toBeGreaterThan(before);
      await expect(page.getByText("71.3 of 100 hours")).toBeVisible();

      await setNeon({ mode: "ok" });
      await page.goto("/system/services/neon");
      await expect(page.getByText("Checking now.")).toHaveCount(0, {
        timeout: 30_000,
      });
      await expect(page.getByText("80 of 100 hours")).toBeVisible();
    });
  } finally {
    await putBack();
  }
});

test("Confirm coming back to a service's page after more than a minute away reads that service again, and it is never read on a timer", async ({
  page,
  shared,
}) => {
  void shared;
  test.setTimeout(180_000);
  try {
    await page.clock.install();
    await asSystemAdmin(page, async () => {
      await page.goto("/system/services/neon");
      await refresh(page);
      const before = await neonReads();

      await page.clock.runFor(10 * 60_000);
      await page.waitForLoadState("load");
      expect(await neonReads(), "left open, nothing is read").toBe(before);

      await expect(async () => {
        await page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", {
            value: "hidden",
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
        });
        await page.clock.fastForward(61_000);
        await page.evaluate(() => {
          Object.defineProperty(document, "visibilityState", {
            value: "visible",
            configurable: true,
          });
          document.dispatchEvent(new Event("visibilitychange"));
        });
        expect(await neonReads()).toBeGreaterThan(before);
      }).toPass({ timeout: 90_000, intervals: [3_000] });
    });
  } finally {
    await putBack();
  }
});
