import { connection } from "next/server";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { loadServiceAccounts } from "@/server/services/accounts";
import type { ServiceSlug } from "@/server/services/list";
import { lastReadings } from "@/server/services/readings";
import type { Read, Reading } from "@/server/services/reading";

/** What a Services page opens with: the last answers, the accounts and the time zone. */
export async function loadServicesPage(services: readonly ServiceSlug[]) {
  // Read when asked for, not when the app is built.
  await connection();
  const db = getDb();
  const [kept, accounts, settings] = await Promise.all([
    lastReadings(db, services),
    loadServiceAccounts(db),
    getChapterSettings(db),
  ]);
  const last: Partial<Record<ServiceSlug, Read>> = {};
  for (const slug of services) {
    const k = kept.get(slug);
    if (k)
      last[slug] = {
        slug,
        at: k.at.toISOString(),
        reading: k.value as Reading,
      };
  }
  return {
    last,
    accounts: Object.fromEntries(accounts),
    timeZone: settings.timeZone,
  };
}
