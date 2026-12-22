import { createHmac } from "node:crypto";

const MARK = "deleted:";

export const isDeletedApoonlineId = (id: string) => id.startsWith(MARK);

/**
 * What stays of the APOonline ID of someone whose account was deleted. The ID
 * can't be read back from it without HQ's secret, but the same ID always gives
 * the same mark, so importing the national site's list again knows to leave
 * them out instead of adding them, details and all, as someone new.
 */
export const deletedApoonlineId = (apoonlineId: string) =>
  `${MARK}${createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "")
    .update(apoonlineId)
    .digest("hex")}`;
