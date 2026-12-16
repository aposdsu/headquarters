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
   * not /events itself.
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
    // Placeholder copy, not yet worded by the designer.
    covers: "The audit log page: every change in HQ, who made it and when",
    paths: ["/admin/audit"],
  },
  {
    name: "backup-overdue-email",
    label: "Backup overdue email",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "The daily email to the system admin and the advisor when the nightly backup is more than 48 hours old",
    // It sends email and has no pages.
    paths: [],
  },
  {
    name: "bug-reports",
    label: "Bug reports",
    // Placeholder copy, not yet worded by the designer.
    covers: "Report a bug in the menu, which files a public GitHub issue",
    // No pages of its own: a dialog over whichever page the member is on.
    paths: [],
  },
  {
    name: "calendar-reading",
    label: "Calendar reading",
    covers:
      "Connecting a Google Calendar, seeing your own events, showing or hiding each calendar, and the Free time heat map",
    // The Events page is always there; only its Google parts are switched.
    paths: ["/settings/google-calendar", "/free-time"],
  },
  {
    name: "chapter-setup",
    label: "Chapter setup",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "The setup checklist and the settings for the chapter: its name, time zone, logo and color, and the menu's pages and links",
    // Settings itself isn't behind it: the Chapter groups only show while
    // it's on (app/(app)/(shell)/settings/groups.ts).
    paths: ["/setup", "/settings/chapter"],
  },
  {
    name: "family-tree",
    label: "Family tree",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "The family tree, Everyone in a family, Manage families, and bigs and littles on profiles",
    // Under the roster's "/members"; the longer path wins.
    paths: ["/members/family-tree"],
  },
  {
    name: "force-password-reset",
    label: "Force password reset",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "An officer forcing a member's password reset from their profile, and the page a member sees when they sign in with the old password",
    // The page a member sees signing in with the old password; the menu entry
    // and action are on a member's profile.
    paths: ["/reset-required"],
    signedOut: true,
  },
  {
    name: "two-step-sign-in",
    label: "Two-step sign-in",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "The system admin's two-step sign-in rules for admins and members, setting it up, and the code asked for at sign-in",
    // The code step after signing in (signed out until it's done), setting it
    // up, and the Account page's setup and backup codes pages. The rules live
    // on the system admin's Settings, which says while the switch is off.
    paths: ["/two-step", "/settings/account/two-step"],
    signedOut: true,
  },
  {
    name: "google-sign-in",
    label: "Google sign-in",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Connecting a Google account from the account page, and signing in with it",
    // No pages of its own: the box lives on the account page and the button
    // on the sign-in page, which each decide for themselves.
    paths: [],
  },
  {
    name: "graduation-order",
    label: "Graduation order",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "The graduation order on the Account types page, and graduating selected members from Membership",
    // Parts of other features' pages, which each leave them out.
    paths: [],
  },
  {
    name: "groups-and-positions",
    label: "Groups and positions",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Groups and positions: making groups and their positions, choosing the executive board, and assigning who holds each position for a term",
    paths: ["/groups"],
  },
  {
    name: "member-timeline",
    label: "Member timeline",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "The timeline on a member's profile: when they joined, their account type and positions each term, and officers' private notes",
    // A box on the profile, with no pages of its own.
    paths: [],
  },
  {
    name: "notifications",
    label: "Notifications",
    // Placeholder copy, not yet worded by the designer.
    covers: "The bell and the notifications page, and sending notifications",
    paths: ["/notifications"],
  },
  {
    name: "invitations",
    label: "Invitations",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Inviting a person by email, importing a spreadsheet of people, the list of invitations, and accepting one",
    // The first two sit under the roster's "/members"; the longer path wins.
    // The other two are the invited person's: the link's page, which they
    // open signed out, and onboarding.
    paths: ["/members/invitations", "/members/import", "/invite", "/welcome"],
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
    // Placeholder copy, not yet worded by the designer.
    covers:
      "The Members page, member profiles and Edit profile, adding a member by hand, and the chapter's profile fields",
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
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Permissions: making roles and granting them to a group, a position, an account type or one member for a term",
    paths: ["/permissions"],
  },
  {
    name: "requirements",
    label: "Requirements",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Manage requirements: what members owe each term, with its parts, color and cap on outside credit",
    paths: ["/requirements"],
  },
  {
    name: "events",
    label: "Events",
    // Placeholder copy, not yet worded by the designer.
    covers:
      "Creating and editing chapter events, each event's page, and volunteering to chair",
    // The Events page itself is always there; the pages under it are this
    // feature's.
    paths: ["/events/*"],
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

/** The feature whose pages include this path, if any. */
export function featureForPath(pathname: string): Feature | null {
  const test = TEST_PAGES[pathname];
  if (test) return test;
  // The longest path wins, so a page under another feature's path can have
  // a switch of its own.
  let found: { feature: Feature; length: number } | null = null;
  for (const f of FEATURES as readonly Entry[]) {
    for (const p of f.paths) {
      const below = p.endsWith("/*");
      const base = below ? p.slice(0, -2) : p;
      const matches = below
        ? pathname.startsWith(`${base}/`)
        : pathname === p || pathname.startsWith(`${p}/`);
      if (matches && p.length > (found?.length ?? -1)) {
        found = { feature: f.name as Feature, length: p.length };
      }
    }
  }
  return found?.feature ?? null;
}
