// What the page someone may not open says. Both keep the period, so a sentence
// such as "You don't have access to that folder." on an allowed page is no match.
export const REFUSED_PAGE = /don.t have access\./i;

/** For a path that may answer with either page. */
export const REFUSED_OR_NOT_FOUND = /not found|don.t have access\./i;
