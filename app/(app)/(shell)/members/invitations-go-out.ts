import { format, parseISO } from "date-fns";

/**
 * When an import's invitations go out, for its last step: soon, or on the day
 * HQ opens ("2027-01-01"). The second is placeholder copy, not yet worded by
 * the designer.
 */
export const invitationsGoOut = (on: string | null) =>
  on
    ? `Invitations go out on ${format(parseISO(on), "MMMM d")}. Nobody is emailed before then.`
    : "Invitations go out over the next few minutes.";
