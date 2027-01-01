import { getDb } from "../../server/db/index.ts";
import { expect } from "../support/test";
import { GITHUB_APP_REPOSITORY } from "./fake-github-server";
import { click, isPhone, openMenu, shot } from "./shell-helpers";
import { asSystemAdmin, signInMember, test } from "./system-page-helpers";

// The Email templates page (/system/email-templates) in the system admin area:
// every kind of email with its name and when it's sent, and for each one a
// page with its subject, a preview of the real message at desktop and phone
// width, and a link to the file that builds it.
//
// Assumed from server/email/previews.ts: EMAIL_PREVIEWS, each entry
// { kind, name, when, source, build() }. The preview is an iframe; the width
// choice is a tab or button named "Desktop" and "Phone".

async function previews() {
  const { EMAIL_PREVIEWS } = await import("../../server/email/previews.ts");
  return EMAIL_PREVIEWS as {
    kind: string;
    name: string;
    when: string;
    source: string;
    build: () =>
      | Promise<{ subject: string; html: string }>
      | {
          subject: string;
          html: string;
        };
  }[];
}

async function counts() {
  const { $client } = getDb();
  const one = async (sql: string) =>
    Number((await $client.query(sql)).rows[0]!.n);
  return {
    outbox: await one("select count(*)::int as n from outbox"),
    sends: await one("select count(*)::int as n from email_sends"),
    log: await one("select count(*)::int as n from email_log"),
  };
}

test("Confirm the system admin's menu has an Email templates page that lists every type of email with its name and when it's sent", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    const all = await previews();
    const menu = isPhone(page) ? await openMenu(page) : page;
    await click(menu.getByRole("link", { name: "Email templates" }));
    await expect(page).toHaveURL(/\/system\/email-templates$/);
    await expect(
      page.getByRole("heading", { name: "Email templates" }),
    ).toBeVisible();
    for (const p of all) {
      await expect(
        page.getByRole("link", { name: p.name, exact: true }),
        `${p.kind} is listed`,
      ).toBeVisible();
      await expect(page.getByText(p.when, { exact: true })).toBeVisible();
    }
    await shot(page, testInfo, "email-templates-list");
  });
});

test("Confirm choosing an email shows its subject and a preview of the real message, at desktop and phone width", async ({
  page,
}, testInfo) => {
  await asSystemAdmin(page, async () => {
    const [first] = await previews();
    const built = await first!.build();
    await page.goto("/system/email-templates");
    await click(page.getByRole("link", { name: first!.name, exact: true }));
    await expect(page).toHaveURL(
      new RegExp(`/system/email-templates/${first!.kind}$`),
    );
    await expect(page.getByText(built.subject).first()).toBeVisible();

    const frame = page.locator("iframe");
    await expect(frame).toBeVisible();
    const inside = page.frameLocator("iframe");
    await expect(inside.locator("#hq-email")).toBeVisible();

    const choose = (name: string) =>
      page
        .getByRole("tab", { name })
        .or(page.getByRole("button", { name }))
        .or(page.getByRole("radio", { name }));
    await click(choose("Desktop"));
    await expect
      .poll(async () => (await frame.boundingBox())?.width ?? 0)
      .toBeGreaterThanOrEqual(600);
    await shot(page, testInfo, "email-preview-desktop");
    await click(choose("Phone"));
    await expect
      .poll(async () => (await frame.boundingBox())?.width ?? 0)
      .toBeLessThanOrEqual(420);
    await expect(inside.locator("#hq-email")).toBeVisible();
    await shot(page, testInfo, "email-preview-phone");
  });
});

test("Confirm every preview uses made-up data, and opening them sends nothing and queues nothing", async ({
  page,
}) => {
  await asSystemAdmin(page, async (admin) => {
    const before = await counts();
    for (const p of await previews()) {
      await page.goto(`/system/email-templates/${p.kind}`);
      const inside = page.frameLocator("iframe");
      await expect(inside.locator("#hq-email"), p.kind).toBeVisible();
      const srcdoc =
        (await page.locator("iframe").getAttribute("srcdoc")) ?? "";
      const frameBody = await inside.locator("body").innerHTML();
      expect(
        srcdoc + frameBody,
        `${p.kind} shows the admin's own address`,
      ).not.toContain(admin.email);
      const seeded = await getDb().$client.query(
        "select email from members where email is not null limit 50",
      );
      const shown = await inside.locator("body").innerHTML();
      for (const row of seeded.rows as { email: string }[])
        expect(shown, `${p.kind} shows a member's address`).not.toContain(
          row.email,
        );
    }
    expect(await counts()).toEqual(before);
  });
});

test("Confirm each preview has a View source on GitHub link to the file that builds that email", async ({
  page,
}, testInfo) => {
  const repository = GITHUB_APP_REPOSITORY.replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&",
  );
  await asSystemAdmin(page, async () => {
    for (const p of await previews()) {
      await page.goto(`/system/email-templates/${p.kind}`);
      const source = page.getByRole("link", { name: "View source on GitHub" });
      await expect(source, p.kind).toBeVisible();
      const href = await source.getAttribute("href");
      expect(href, p.kind).toMatch(
        new RegExp(
          `^https://github\\.com/${repository}/blob/[^/]+/${p.source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`,
        ),
      );
    }
    await shot(page, testInfo, "email-preview-source-link");
  });
});

test("Confirm a member, an admin and someone signed out can't open the Email templates pages", async ({
  page,
  browser,
}) => {
  const [first] = await previews();
  const paths = [
    "/system/email-templates",
    `/system/email-templates/${first!.kind}`,
  ];
  for (const admin of [false, true]) {
    await signInMember(page.context(), { admin });
    for (const path of paths) {
      for (const headers of [{ RSC: "1" }, {}] as Record<string, string>[]) {
        const res = await page.request.get(path, { headers, maxRedirects: 0 });
        expect(res.status(), `${path} as ${admin ? "admin" : "member"}`).toBe(
          404,
        );
        expect(await res.text()).not.toContain(first!.name);
      }
    }
  }
  const anonymous = await browser.newContext();
  try {
    for (const path of paths) {
      const res = await anonymous.request.get(path, { maxRedirects: 0 });
      expect(res.status(), `${path} signed out`).not.toBe(200);
      expect(await res.text()).not.toContain(first!.name);
    }
  } finally {
    await anonymous.close();
  }
});
