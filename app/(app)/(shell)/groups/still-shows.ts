/**
 * What someone's record says once they're taken off a position, for the
 * question asked first. `kept` is whether HQ shows that they held it: only for
 * a term that's running, while the chapter's setting is on. Placeholder copy
 * for that, not yet worded by the designer.
 */
export const theirProfile = (term: string, kept: boolean) =>
  kept
    ? `Their profile still shows they held it in ${term}, with the dates, unless they were added by mistake.`
    : `Their profile no longer shows they held it in ${term}.`;

/** That, after what they lose now: one sentence without the dates, two with. */
export const losesAndShows = (loses: string, term: string, kept: boolean) => {
  const profile = theirProfile(term, kept);
  return kept
    ? `${loses}. ${profile}`
    : `${loses}, and ${profile.replace(/^T/, "t")}`;
};
