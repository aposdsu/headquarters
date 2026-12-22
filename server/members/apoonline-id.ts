import { createHmac } from "node:crypto";

const MARK = "deleted:";

const keyed = (value: string) =>
  createHmac("sha256", process.env.BETTER_AUTH_SECRET ?? "")
    .update(value)
    .digest("hex");

/** Starts every mark made with HQ's secret as it is now, so one made with another shows. */
const markStart = () => `${MARK}${keyed("which secret").slice(0, 8)}:`;

export const isDeletedApoonlineId = (id: string) => id.startsWith(MARK);

export const madeWithThisSecret = (mark: string) =>
  mark.startsWith(markStart());

/**
 * What stays of the APOonline ID of someone whose account was deleted. The ID
 * can't be read back from it without HQ's secret, but the same ID always gives
 * the same mark, so importing the national site's list again knows to leave
 * them out instead of adding them, details and all, as someone new.
 */
export const deletedApoonlineId = (apoonlineId: string) =>
  `${markStart()}${keyed(apoonlineId)}`;
