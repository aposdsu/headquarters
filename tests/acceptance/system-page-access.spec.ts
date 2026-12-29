import { eq } from "drizzle-orm";
import { getDb } from "../../server/db/index.ts";
import { systemAdmins } from "../../server/db/schema.ts";
import { expect } from "../support/test";
import { switchOn } from "../support/switches";
import { asSystemAdmin, signInMember, test } from "./system-page-helpers";
import { isPhone, openMenu } from "./shell-helpers";

// A chapter member, even an admin, who fetches a /system page's server component
// directly (what a client-side navigation does, with the RSC header) is told
// the page isn't found, and gets none of its data. The layout isn't re-run on
// that request, so each page has to check for itself.
const PATHS = [
  "/system",
  "/system/admins",
  "/system/feature-switches",
  "/system/feature-switches/not-a-real-switch",
  "/system/settings",
  "/system/settings/alerts",
  "/system/settings/messages",
  "/system/settings/alerts/database-hours",
  "/system/settings/two-step",
  "/system/settings/uploads",
  "/system/error-check",
  "/system/error-check/page",
];

test("Confirm an admin gets not found from every system page's server component", async ({
  page,
}) => {
  await signInMember(page.context(), { admin: true });
  for (const path of PATHS) {
    for (const headers of [{ RSC: "1" }, {}] as Record<string, string>[]) {
      const res = await page.request.get(path, {
        headers,
        maxRedirects: 0,
      });
      expect(res.status(), `${path} ${JSON.stringify(headers)}`).toBe(404);
      const body = await res.text();
      expect(body, path).not.toMatch(/Database hours|Data transfer|Limits/);
    }
  }
});

// The proxy lets the system admin's own session through whatever its two-step
// state, so a request from one who hasn't finished setting up reaches the
// render. The request is the one a real client-side navigation sends (its
// router state says the layouts are already on screen, so they don't run), as
// captured from a click, so the page's own check is all that stands between it
// and the data.
test("Confirm a system admin who hasn't finished two-step setup gets not found from every system page's server component", async ({
  page,
}) => {
  await asSystemAdmin(page, async (admin) => {
    const sent: Record<string, string>[] = [];
    page.on("request", (r) => {
      const h = r.headers();
      // Opening the drawer makes Next prefetch the link; only the navigation counts.
      if (
        h["rsc"] &&
        !h["next-router-prefetch"] &&
        new URL(r.url()).pathname === "/system/admins"
      )
        sent.push({ ...h, "x-search": new URL(r.url()).search });
    });
    // On a phone the Admins link is only in the drawer, which has no links
    // until it is open.
    if (isPhone(page)) await openMenu(page);
    await page.evaluate(() =>
      (
        document.querySelector('a[href="/system/admins"]') as HTMLElement
      ).click(),
    );
    await expect(page).toHaveURL(/\/system\/admins$/);
    expect(sent.length, "the click sent a server component request").toBe(1);
    const { "x-search": search, ...all } = sent[0];
    const headers = Object.fromEntries(
      Object.entries(all).filter(([k]) => k === "rsc" || k.startsWith("next-")),
    );
    const get = (path: string) =>
      page.request.get(path + search, { headers, maxRedirects: 0 });

    // Signed in with two-step done, the same request is answered.
    const open = await get("/system/settings/uploads");
    expect(open.status()).toBe(200);
    expect(await open.text()).not.toContain("NEXT_HTTP_ERROR_FALLBACK;404");

    await getDb()
      .update(systemAdmins)
      .set({ twoFactorEnabled: false })
      .where(eq(systemAdmins.id, admin.id));
    try {
      for (const path of PATHS) {
        // A switched-off feature's page, and a feature-switch address whose
        // name isn't a feature, are turned away before they render.
        if (
          path === "/system/feature-switches/not-a-real-switch" ||
          (path === "/system/settings/messages" && !switchOn("messages"))
        ) {
          const res = await get(path);
          expect(res.status(), path).toBe(404);
          expect(await res.text(), path).not.toMatch(
            /Database hours|Data transfer|Limits|Number of people|Groups that are already bigger/,
          );
          continue;
        }
        // The page's own not-found arrives inside a streamed 200, as the
        // not-found error, with none of the page's data.
        const body = await (await get(path)).text();
        expect(body, path).toContain("NEXT_HTTP_ERROR_FALLBACK;404");
        expect(body, path).not.toMatch(/Database hours|Data transfer|Limits/);
      }
    } finally {
      await getDb()
        .update(systemAdmins)
        .set({ twoFactorEnabled: true })
        .where(eq(systemAdmins.id, admin.id));
    }
  });
});
