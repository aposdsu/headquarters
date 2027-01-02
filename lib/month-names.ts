// Written out rather than read from Intl, so the server and the browser
// always agree on them.

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "Jan" to "Dec". */
export const SHORT_MONTH_NAMES = MONTH_NAMES.map((m) => m.slice(0, 3));
