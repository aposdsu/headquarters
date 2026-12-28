import type { Database } from "../db/index.ts";
import { serviceAccounts } from "../db/schema.ts";

export type ServiceAccount = { account: string; others: string };

/** Who signs in to each service, by its address. A service not in it: not recorded. */
export async function loadServiceAccounts(
  db: Database,
): Promise<Map<string, ServiceAccount>> {
  const rows = await db.select().from(serviceAccounts);
  return new Map(
    rows.map((r) => [r.service, { account: r.account, others: r.others }]),
  );
}
