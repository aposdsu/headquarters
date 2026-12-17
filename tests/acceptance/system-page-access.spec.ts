import { expect } from "../support/test";
import { signInMember, test } from "./system-page-helpers";

// A chapter member with no grant who fetches a /system page's server component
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
  "/system/settings/alerts/database-hours",
  "/system/settings/two-step",
  "/system/settings/uploads",
];

test("Confirm a member without a grant gets not found from every system page's server component", async ({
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
      expect(body, path).not.toMatch(/Compute hours|Data transfer|Backups/);
    }
  }
});
