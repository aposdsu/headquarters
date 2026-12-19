// The Events page's choices kept in cookies, so the server draws them on the
// first paint: the Show the member picked, and whether desktop's column of
// sign-ups and free time is hidden.
export const SHOW_COOKIE = "events-show";
export const SUMMARY_COOKIE = "events-summary";

/** Saves one of them in the browser for a year. */
export const setCookie = (name: string, value: string) => {
  document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax`;
};
