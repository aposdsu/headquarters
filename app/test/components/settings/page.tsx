import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AppShell } from "@/app/(app)/_shell/shell";
import {
  SettingsFrame,
  SettingsList,
} from "@/app/(app)/(shell)/settings/frame";
import type { SettingsGroup } from "@/app/(app)/(shell)/settings/groups";
import {
  GoogleConnection,
  type AccountRow,
  type CameBack,
} from "@/app/(app)/(shell)/settings/chapter/google/google-connection";
import {
  GoogleFlashes,
  GoogleSignInBox,
  type GoogleBack,
} from "@/app/(app)/(shell)/settings/account/google-sign-in-box";
import { EmailChangeFlash } from "@/app/(app)/(shell)/settings/account/email-flash";
import { GeneralForm } from "@/app/(app)/(shell)/settings/chapter/general/general-form";
import { MenuSettingsView } from "@/app/(app)/(shell)/settings/chapter/menu/menu-settings";
import { otherTimeZones } from "@/lib/time-zones";
import { onChapterColor } from "@/server/chapter-settings";
import { buildMenu, menuPageGroups, type MenuSettings } from "@/server/menu";

// Test-only: Settings › Chapter inside the shell, with fixed data, for
// looking at the screens without a database. `?group=general` or
// `?group=menu`; with neither, the phone's list of groups. Like ../page.tsx,
// only served when APP_TEST_PAGES=1. Saving does nothing useful here.

const GROUPS: SettingsGroup[] = [
  {
    slug: "general",
    section: "Chapter",
    label: "General",
    href: "/test/components/settings?group=general",
    icon: "settings",
    summary: "APO HQ · Pacific time",
  },
  {
    slug: "menu",
    section: "Chapter",
    label: "Menu",
    href: "/test/components/settings?group=menu",
    icon: "panel-left",
    summary: "18 pages shown · 1 hidden · 2 links",
  },
  {
    slug: "google",
    section: "Chapter",
    label: "Google connection",
    href: "/test/components/settings?group=google",
    icon: "link-2",
    summary: "Sending account disconnected",
    tone: "danger",
  },
];

// Google connection: `?group=google&state=` never, connected or broken,
// and `&came=` wrong-account or cancelled for Google's return.
const SENDING = "notifications@example.test";
const CALENDAR = "calendar@example.test";
const FILES = "files@example.test";
function googleRows(state: string | undefined): AccountRow[] {
  const base = {
    connectedOn: "Mar 2",
    connectedBy: "Priya Raman",
    endedAt: null,
    waiting: 0,
  };
  const calendar: AccountRow = {
    ...base,
    account: "calendar",
    address: CALENDAR,
    state: state === "never" ? "never" : "connected",
  };
  const sending: AccountRow =
    state === "never"
      ? { ...base, account: "sending", address: SENDING, state: "never" }
      : state === "connected"
        ? { ...base, account: "sending", address: SENDING, state: "connected" }
        : {
            ...base,
            account: "sending",
            address: SENDING,
            state: "broken",
            endedAt: "Mar 14 at 9:20 AM",
            waiting: 37,
          };
  const files: AccountRow = {
    ...base,
    account: "files",
    address: FILES,
    state: state === "never" ? "never" : "connected",
  };
  return [sending, calendar, files];
}
function googleCameBack(came: string | undefined): CameBack {
  if (came === "wrong-account") {
    return {
      kind: "wrong-account",
      account: "sending",
      signedInAs: "priya.raman@example.test",
    };
  }
  return came === "cancelled" ? { kind: "cancelled" } : null;
}

// Sign in with Google on Account: `?group=account&state=` never (the
// default), connected or no-password, and `&came=` cancelled or wrong-address.
const MEMBER_EMAIL = "riley.nguyen@example.test";
function accountCameBack(came: string | undefined): GoogleBack {
  if (came === "wrong-address") {
    return { kind: "wrong-address", google: "riley.n@example.org" };
  }
  return came === "cancelled" ? { kind: "cancelled" } : null;
}

const MENU: MenuSettings = {
  order: ["/owe", "/events"],
  hidden: ["/store"],
  links: [
    { id: "1", name: "Discord", url: "https://discord.gg/apo-sdsu-example" },
    {
      id: "2",
      name: "Chapter website",
      url: "https://www.example.org/a/long/address/that/gets/cut/short",
    },
  ],
};

export const instant = false;
export default async function SettingsExamplePage({
  searchParams,
}: PageProps<"/test/components/settings">) {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  const { group, state, came } = await searchParams;
  const color = "#003087";
  return (
    <AppShell
      shell={{
        appName: "APO HQ",
        chapterColor: color,
        onChapterColor: onChapterColor(color),
        logoUrl: null,
        menu: buildMenu(
          { isAdmin: true, can: () => true, isOn: () => true },
          MENU,
        ),
        member: {
          name: "Riley Nguyen",
          initials: "RN",
          email: "riley.nguyen@example.test",
        },
        notifications: { count: 0 },
        profileOn: true,
        bugReports: false,
        announcements: false,
        blog: false,
        testing: [],
        collapsed: false,
        googleWarning:
          group === "warning"
            ? {
                lead: "HQ can't send email.",
                text: "Google ended its access to the sending account. 37 emails are waiting.",
              }
            : null,
        banners: [],
        popups: [],
      }}
    >
      <SettingsFrame groups={GROUPS}>
        {group === "general" ? (
          <GeneralForm
            saved={{
              name: "APO",
              contactEmail: "",
              timeZone: "America/Los_Angeles",
              color,
              workspaceDomain: "example.org",
              progressSoFar: false,
              showEndedPositions: true,
            }}
            sendingEmail="notifications@app.example.org"
            requirements
            accountsOnDomain={0}
            logoUrl={null}
            otherZones={otherTimeZones("America/Los_Angeles")}
          />
        ) : group === "menu" ? (
          <MenuSettingsView
            groups={menuPageGroups(() => true, MENU)}
            links={MENU.links}
          />
        ) : group === "account" ? (
          <div className="flex flex-col gap-4 lg:gap-6">
            {/* A change to the sign-in email waiting to be confirmed, or a
                link that expired. */}
            <EmailChangeFlash
              memberId="00000000-0000-4000-8000-000000000000"
              current={MEMBER_EMAIL}
              waiting={state === "email-waiting" ? "riley.n@gmail.com" : null}
              cameBack={came === "email-expired" ? "expired" : null}
            />
            <GoogleFlashes
              email={MEMBER_EMAIL}
              cameBack={accountCameBack(
                typeof came === "string" ? came : undefined,
              )}
            />
            <GoogleSignInBox
              connection={
                state === "connected" || state === "no-password"
                  ? { email: MEMBER_EMAIL, connectedOn: "Mon, Mar 15" }
                  : null
              }
              hasPassword={state !== "no-password"}
              calendarConnected
            />
          </div>
        ) : group === "google" ? (
          <GoogleConnection
            rows={googleRows(typeof state === "string" ? state : undefined)}
            cameBack={googleCameBack(
              typeof came === "string" ? came : undefined,
            )}
          />
        ) : (
          <SettingsList groups={GROUPS} />
        )}
      </SettingsFrame>
    </AppShell>
  );
}
