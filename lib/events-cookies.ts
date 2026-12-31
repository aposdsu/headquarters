// The Events page's choices kept in cookies, so the server draws them on the
// first paint: the Show the member picked, whether desktop's two columns are
// hidden, and how wide each is.
export const SHOW_COOKIE = "events-show";
export const SUMMARY_COOKIE = "events-summary";
export const FILTERS_COOKIE = "events-filters";
export const SUMMARY_WIDTH_COOKIE = "events-summary-width";
export const FILTERS_WIDTH_COOKIE = "events-filters-width";

/** Saves one of them in the browser for a year. */
export const setCookie = (name: string, value: string) => {
  document.cookie = `${name}=${value}; path=/; max-age=31536000; samesite=lax`;
};

/** A width kept in a cookie, or the normal one when it's missing or not a number. */
export const widthFrom = (value: string | undefined, normal: number) => {
  const width = Number(value);
  return Number.isFinite(width) && width > 0 ? Math.round(width) : normal;
};
