// The Events page's choices kept in cookies, so the server draws them on the
// first paint: the Show the member picked and whether the sign-ups and free
// time sidebar is hidden.
export const SHOW_COOKIE = "events-show";
export const SUMMARY_COOKIE = "events-summary";
/**
 * Whether the filters sidebar was just hidden or shown. It lives a minute, long
 * enough to cover a reload before the member's saved choice reaches the
 * server; after that the saved choice speaks.
 */
export const FILTERS_COOKIE = "events-filters";

/** Saves one of them in the browser, for a year unless told otherwise. */
export const setCookie = (
  name: string,
  value: string,
  maxAge = 31536000,
) => {
  document.cookie = `${name}=${value}; path=/; max-age=${maxAge}; samesite=lax`;
};
