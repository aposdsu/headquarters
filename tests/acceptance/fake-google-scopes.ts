// Which permissions Google accepts for each call the fakes answer, and the
// answer Google gives without one. Not a test file. The lists are the ones in
// Google's API reference; any one permission in a list is enough.
const all = (...names: string[]) =>
  names.map((name) => `https://www.googleapis.com/auth/${name}`);

export const APP_CREATED =
  "https://www.googleapis.com/auth/calendar.app.created";

const calendarsWrite = all(
  "calendar",
  "calendar.app.created",
  "calendar.calendars",
);
const aclWrite = all("calendar", "calendar.acls");
const eventsWrite = all(
  "calendar",
  "calendar.app.created",
  "calendar.events",
  "calendar.events.owned",
);

export const NEEDS = {
  calendarsWrite,
  calendarsRead: [
    ...calendarsWrite,
    ...all("calendar.calendars.readonly", "calendar.readonly"),
  ],
  calendarList: all(
    "calendar",
    "calendar.readonly",
    "calendar.calendarlist",
    "calendar.calendarlist.readonly",
  ),
  aclWrite,
  aclRead: [...aclWrite, ...all("calendar.acls.readonly")],
  eventsWrite,
  eventsRead: [
    ...eventsWrite,
    ...all(
      "calendar.events.readonly",
      "calendar.events.owned.readonly",
      "calendar.events.public.readonly",
      "calendar.events.freebusy",
      "calendar.readonly",
    ),
  ],
  // Moving is not among what "calendar.app.created" allows.
  eventsMove: all("calendar", "calendar.events", "calendar.events.owned"),
  gmailSend: all("gmail.send", "gmail.compose", "gmail.modify"),
  gmailRead: all("gmail.readonly", "gmail.modify"),
  // Reading headers only, with no search.
  gmailMetadata: all("gmail.readonly", "gmail.modify", "gmail.metadata"),
  drive: all("drive", "drive.file"),
};

/**
 * The permissions that count on a calendar the app didn't make, such as one
 * someone shares: "calendar.app.created" covers only the app's own.
 */
export const notAppMade = (needs: string[]) =>
  needs.filter((scope) => scope !== APP_CREATED);

export const allows = (granted: Iterable<string>, needs: string[]) => {
  const has = new Set(granted);
  return needs.some((scope) => has.has(scope));
};

/** Google's answer (status 403) to a call made without the permission. */
export const INSUFFICIENT = {
  error: {
    code: 403,
    message: "Request had insufficient authentication scopes.",
    errors: [
      {
        message: "Insufficient Permission",
        domain: "global",
        reason: "insufficientPermissions",
      },
    ],
    status: "PERMISSION_DENIED",
  },
};
