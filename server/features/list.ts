// The fixed list of feature switches: one per feature still
// being built, in the order the Feature switches page shows them. A typo in a
// name fails the type check instead of silently hiding a feature. A switch is
// removed from here once its feature has been on for everyone for two weeks.

type Entry = {
  readonly name: string;
  /** The feature's name on the Feature switches page. */
  readonly label: string;
  /** What it covers, under the name. */
  readonly covers: string;
  /**
   * The paths its pages live under, such as "/calendar". The proxy answers
   * 404 for them while the switch is off, so each must also be in proxy.ts's
   * matcher (a test checks). "/events/*" covers the pages under /events but
   * not /events itself; a "*" between slashes stands for any one part, so
   * "/events/" + "*" + "/check-in" is every event's check-in page.
   */
  readonly paths: readonly string[];
  /**
   * Set when visitors reach its pages signed out, so the proxy reads the
   * switch for them too (it skips the read for other signed-out requests).
   */
  readonly signedOut?: true;
};

export const FEATURES = [
  {
    name: "audit-log",
    label: "Audit log",
    covers: "The Audit log page: every change, who made it and when",
    paths: ["/admin/audit"],
  },
  {
    name: "backup-overdue-email",
    label: "Backup overdue email",
    covers:
      "The email to the system admin and the advisor when a backup is late",
    // It sends email and has no pages.
    paths: [],
  },
  {
    name: "bug-reports",
    label: "Bug reports",
    covers: "Report a bug in the menu, which posts a public GitHub issue",
    // No pages of its own: a dialog over whichever page the member is on.
    paths: [],
  },
  {
    name: "calendar-reading",
    label: "Calendar reading",
    covers:
      "Connecting a Google Calendar, your own events on the calendar, and Free time",
    // The Events page is always there; only its Google parts are switched.
    paths: ["/settings/google-calendar", "/free-time"],
  },
  {
    name: "chapter-setup",
    label: "Chapter setup",
    covers:
      "The setup checklist, and the chapter's name, time zone, logo, color and menu",
    // Settings itself isn't behind it: the Chapter groups only show while
    // it's on (app/(app)/(shell)/settings/groups.ts).
    paths: ["/setup", "/settings/chapter"],
  },
  {
    name: "family-tree",
    label: "Family tree",
    covers: "The family tree, families, and bigs and littles on profiles",
    // Under the roster's "/members"; the longer path wins.
    paths: ["/members/family-tree"],
  },
  {
    name: "force-password-reset",
    label: "Force password reset",
    covers: "Making a member choose a new password at their next sign-in",
    // The page a member sees signing in with the old password; the menu entry
    // and action are on a member's profile.
    paths: ["/reset-required"],
    signedOut: true,
  },
  {
    name: "two-step-sign-in",
    label: "Two-step sign-in",
    covers:
      "The two-step sign-in rules, setting it up, and the code at sign-in",
    // The code step after signing in (signed out until it's done), setting it
    // up, and the Account page's setup and backup codes pages. The rules live
    // on the system admin's Settings, which says while the switch is off.
    paths: ["/two-step", "/settings/account/two-step"],
    signedOut: true,
  },
  {
    name: "google-sign-in",
    label: "Google sign-in",
    covers:
      "Signing in with Google, and connecting a Google account in Settings",
    // No pages of its own: the box lives on the account page and the button
    // on the sign-in page, which each decide for themselves.
    paths: [],
  },
  {
    name: "graduation-order",
    label: "Graduation order",
    covers: "The graduation order, and graduating members from Membership",
    // Parts of other features' pages, which each leave them out.
    paths: [],
  },
  {
    name: "groups-and-positions",
    label: "Groups and positions",
    covers: "Groups, their positions, and who holds each one each term",
    paths: ["/groups"],
  },
  {
    name: "member-timeline",
    label: "Member timeline",
    covers: "The timeline on a member's profile, and officers' private notes",
    // A box on the profile, with no pages of its own.
    paths: [],
  },
  {
    name: "shared-files",
    label: "Shared files",
    covers:
      "The Shared files and Manage shared files pages, and adding a file by link",
    // Folders open at /files/<folder> and /files/manage/<folder>.
    paths: ["/files"],
  },
  {
    name: "notifications",
    label: "Notifications",
    covers: "The bell, the Notifications page, and the notifications HQ sends",
    paths: ["/notifications", "/settings/notifications"],
  },
  {
    name: "invitations",
    label: "Invitations",
    covers:
      "Inviting by email, importing a spreadsheet, and accepting an invitation",
    // The first three sit under the roster's "/members"; the longer path wins.
    // The other two are the invited person's: the link's page, which they
    // open signed out, and onboarding.
    paths: [
      "/members/invitations",
      "/members/import",
      "/members/update",
      "/invite",
      "/welcome",
    ],
    signedOut: true,
  },
  {
    name: "apoonline-import",
    label: "APOonline import",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Importing APOonline's member export: its columns recognised, its account types matched to HQ's, and members already imported found again",
    // No pages of its own: it works on the import page, which Invitations
    // switches.
    paths: [],
  },
  {
    name: "roster",
    label: "Members",
    covers: "The Members page, profiles, and the chapter's profile fields",
    // Your own profile is /profile (the account menu's "Your profile").
    paths: ["/members", "/profile", "/settings/chapter/profile-fields"],
  },
  {
    name: "remove-members",
    label: "Removing members",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Removing a member from the chapter after seeing what changes, the Removed tab, and restoring a removed member",
    // The menu items live on a member's profile; the Removed tab is its own
    // page under Membership (the longer path wins over the roster's).
    paths: ["/members/removed"],
  },
  {
    name: "roles-and-grants",
    label: "Roles and grants",
    covers: "Permissions: roles, and giving them to people for a term",
    paths: ["/permissions"],
  },
  {
    name: "requirements",
    label: "Requirements",
    covers: "Manage requirements: what members owe each term",
    paths: ["/requirements"],
  },
  {
    name: "tasks",
    label: "Tasks",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Tasks officers set for members, ticked off on Requirements and followed on Manage requirements",
    // Requirements (/tasks) itself is always there; the task pages under it
    // are this feature's.
    paths: ["/tasks/*"],
  },
  {
    name: "transitions",
    label: "Transitions",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Hand-overs between terms: the hand-over task, and next term's holders getting a position's permissions once it's done",
    // No pages of its own: the hand-over is a task, and its box is on a
    // position's page.
    paths: [],
  },
  {
    name: "form-builder",
    label: "Form builder",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Tasks done by a form: building its questions, members filling it in, and sending answers",
    // The editor and the form members fill in; the task's own pages stay with
    // Tasks (the longer path wins).
    paths: ["/tasks/*/form", "/tasks/*/answer"],
  },
  {
    name: "events",
    label: "Events",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Creating and editing chapter events, each event's page, and volunteering to chair",
    // The Events page itself is always there; the pages under it, the
    // chapter's Events settings and the closing queue are this feature's.
    paths: ["/events/*", "/settings/chapter/events", "/closing-queue"],
  },
  {
    name: "check-in",
    label: "Check-in",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Checking in to events with the organiser's changing QR code, checking people in by hand, and the chapter's check-in settings",
    // The organiser's screen under each event (the longer path wins over
    // Events'), the page a scan opens, and its Settings group. A member who
    // scans while signed out is sent to sign in, so the switch is read for
    // them too.
    paths: ["/events/*/check-in", "/check-in", "/settings/chapter/check-in"],
    signedOut: true,
  },
  {
    name: "carpools",
    label: "Carpools",
    // Placeholder copy, not yet worded by the designer.
    covers: "Offering to drive to an event and taking a seat in a member's car",
    // The page under each event; the longer path wins over Events'.
    paths: ["/events/*/carpools"],
  },
  {
    name: "waiting-list",
    label: "Waiting lists",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Joining the waiting list of a full event, spots held for members who ask first, and adding or taking people off an event's list",
    // No pages of its own: parts of the event page and a row on Chapter
    // settings › Events, which each leave them out.
    paths: [],
  },
  {
    name: "guests",
    label: "Guests",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Adding guests to an event by email or by name, and changing their answers",
    // No pages of its own: a dialog from More actions and a menu on each
    // guest of the sign-up list.
    paths: [],
  },
  {
    name: "linked-events",
    label: "Linked events",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Linking events into a set whose credit comes once a member has attended every part",
    // No pages of its own: a section of the event form and a row on the
    // event page, which each leave it out.
    paths: [],
  },
  {
    name: "month-calendar",
    label: "Calendar views",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Day, Week and Month on the Events page, Filter, the summary boxes and calendar colors",
    // The Events page and its List view are always there; /calendar opens it
    // in the member's last view. Chapter calendars and who sees each come
    // with it.
    paths: ["/calendar", "/settings/chapter/calendars"],
  },
  {
    name: "subscribed-calendars",
    label: "Subscribed calendars",
    covers: "Adding calendars other chapters share, and their events on Events",
    paths: [
      "/settings/chapter/calendars/subscribe",
      "/settings/chapter/calendars/subscribed",
    ],
  },
  {
    name: "google-calendars",
    label: "Google calendars",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "A public Google calendar for each requirement and chapter calendar, kept in step with HQ's events",
    // It changes Google and has no pages. It's chapter-wide: only "Everyone"
    // turns it on.
    paths: [],
  },
  {
    name: "calendar-adding",
    label: "Adding events to Google Calendar",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Adding the events members sign up for to their own Google Calendar, once Google approves the permission",
    // It works on top of "google-calendars" and has no pages of its own.
    // It's chapter-wide: only "Everyone" turns it on.
    paths: [],
  },
  {
    name: "member-filters",
    label: "Member filters",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Saving filters on the officer table to use again, and filtering the Members page",
    // Parts of the Members page and the officer table, which each leave them
    // out.
    paths: [],
  },
  {
    name: "reports",
    label: "Reports",
    // Placeholder copy, not yet worded by the designer.
    covers: "Reports, starting with the Member details report and its CSV",
    // Named one by one: the report builder's saved reports are every other
    // address under "/reports", and the longer path wins.
    paths: [
      "/reports",
      "/reports/progress",
      "/reports/attendance",
      "/reports/member-details",
    ],
  },
  {
    name: "report-builder",
    label: "Report builder",
    // Placeholder copy, not yet worded by the designer.
    covers: "Building, saving, sharing and downloading your own reports",
    paths: ["/reports/custom", "/reports/new", "/reports/*"],
  },
  {
    name: "group-email",
    label: "Group email",
    // Placeholder copy, not yet worded by the designer.
    covers: "Writing one email to chosen members, and the emails sent",
    paths: ["/group-email"],
  },
  {
    name: "leaderboards",
    label: "Leaderboards",
    covers:
      "The Leaderboards page: each requirement's members ranked by credit",
    paths: ["/leaderboards"],
  },
  {
    name: "announcements",
    label: "Announcements",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Announcements, Manage announcements, and announcements on home and in Search",
    paths: ["/announcements"],
  },
  {
    name: "dues",
    label: "Dues",
    // Placeholder copy, not yet worded by the designer.
    covers: "What I owe, and the Money page's dues, fees and recorded payments",
    paths: ["/owe", "/money"],
  },
  {
    name: "ledger",
    label: "Ledger",
    // Placeholder copy, not yet worded by the designer.
    covers: "The Money page's ledger: money in and out, and its CSV",
    // The Ledger tab is on the Money page, which the dues switch covers.
    paths: ["/money/budgets"],
  },
  {
    name: "home-page",
    label: "Home page",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Customize home: members move and hide the blocks on their home page",
    // A dialog over home, which stays up (in the starting order) while it's off.
    paths: [],
  },
  {
    name: "store",
    label: "Store",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "The chapter store: items, ordering, cancelling, and marking orders paid and picked up",
    // The store, each item and order. Settings › Money, with the Venmo
    // account, shows while dues or the store is on, so neither owns it.
    paths: ["/store"],
  },
] as const satisfies readonly Entry[];

export type Feature = (typeof FEATURES)[number]["name"];

const names: ReadonlySet<string> = new Set(FEATURES.map((f) => f.name));

/** True for a name in the fixed list, such as a value read back from the database. */
export function isFeature(name: string): name is Feature {
  return names.has(name);
}

// Test-only pages that stand in for a feature's pages (APP_TEST_PAGES=1).
const TEST_PAGES: Readonly<Record<string, Feature>> = {
  "/test/feature-switch": "calendar-reading",
};

/** True when visitors reach this feature's pages signed out. */
export function reachedSignedOut(feature: Feature): boolean {
  return (FEATURES as readonly Entry[]).some(
    (f) => f.name === feature && f.signedOut,
  );
}

/**
 * Whether the path is a feature's path or under it, part by part. A "*"
 * part stands for any one part, so a path ending in "*" is only the pages
 * under the rest.
 */
function under(pathname: string, path: string): boolean {
  const have = pathname.split("/");
  const want = path.split("/");
  if (have.length < want.length) return false;
  return want.every((part, i) =>
    part === "*" ? have[i] !== "" : have[i] === part,
  );
}

/** The feature whose pages include this path, if any. */
export function featureForPath(pathname: string): Feature | null {
  const test = TEST_PAGES[pathname];
  if (test) return test;
  // The longest path wins, so a page under another feature's path can have
  // a switch of its own.
  let found: { feature: Feature; length: number } | null = null;
  for (const f of FEATURES as readonly Entry[]) {
    for (const p of f.paths) {
      if (under(pathname, p) && p.length > (found?.length ?? -1)) {
        found = { feature: f.name as Feature, length: p.length };
      }
    }
  }
  return found?.feature ?? null;
}
