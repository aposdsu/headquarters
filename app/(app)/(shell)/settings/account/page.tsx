import { ChevronRight, Mail, RectangleEllipsis } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getAccountSettings } from "@/server/account-settings";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { getCalendarConnection } from "@/server/google/member-calendar";
import { getGoogleSignIn, WRONG_ADDRESS } from "@/server/google/sign-in";
import { getRequestAccess } from "@/server/request";
import {
  GoogleFlashes,
  GoogleSignInBox,
  type GoogleBack,
} from "./google-sign-in-box";
import { TwoStepSection } from "./two-step-section";

// Settings › You › Account: the "Email and password" box, while
// `google-sign-in` is on the "Sign in with Google" box, and the "Two-step
// sign-in" box unless the system admin's rule for the member is Off.
export const instant = false;

type Props = {
  /** None when /settings shows this group first, beside the sub-navigation. */
  searchParams?: Promise<{
    error?: string;
    connected?: string;
    google?: string;
  }>;
};

export default async function AccountPage({ searchParams }: Props) {
  const access = await getRequestAccess();
  const db = getDb();
  const [account, { timeZone }, { error, connected, google } = {}] =
    await Promise.all([
      access ? getAccountSettings(db, access.memberId) : null,
      getChapterSettings(db),
      searchParams,
    ]);
  if (!account || !access) return null;
  const changed = account.passwordChangedAt
    ? `Changed ${formatChapterTime(account.passwordChangedAt, timeZone, "MMM d")}`
    : "Set when you joined";

  const googleOn = await isOn(db, "google-sign-in", access);
  const [connection, calendar] = googleOn
    ? await Promise.all([
        getGoogleSignIn(db, access.memberId),
        getCalendarConnection(db, access.memberId),
      ])
    : [null, null];
  return (
    <div className="flex flex-col gap-4 lg:gap-6">
      {googleOn && (
        <GoogleFlashes
          email={account.email}
          cameBack={cameBack(connected, error, google)}
        />
      )}
      <section
        aria-labelledby="email-and-password"
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <h3
          id="email-and-password"
          className="border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold"
        >
          Email and password
        </h3>
        <ul>
          {/* Changing the email isn't built yet, so the row isn't a link. */}
          <Row icon={<Mail aria-hidden />} title="Email" line={account.email} />
          <Row
            icon={<RectangleEllipsis aria-hidden />}
            title="Password"
            line={changed}
            href="/settings/account/password"
          />
        </ul>
      </section>
      {googleOn && (
        <GoogleSignInBox
          connection={
            connection && {
              email: connection.email,
              connectedOn: formatChapterTime(
                connection.connectedAt,
                timeZone,
                "EEE, MMM d",
              ),
            }
          }
          hasPassword={account.hasPassword}
          calendarConnected={Boolean(calendar)}
        />
      )}
      <TwoStepSection memberId={access.memberId} timeZone={timeZone} />
    </div>
  );
}

/** Better Auth's or Google's reason, as one of the design's flashes. */
function cameBack(
  connected: string | undefined,
  error: string | undefined,
  google: string | undefined,
): GoogleBack {
  if (connected) return { kind: "connected" };
  if (!error) return null;
  if (error === "access_denied") return { kind: "cancelled" };
  if (error === "account_already_linked_to_different_user")
    return { kind: "taken" };
  if (error === WRONG_ADDRESS && google)
    return { kind: "wrong-address", google };
  return { kind: "failed" };
}

function Row({
  icon,
  title,
  line,
  href,
}: {
  icon: ReactNode;
  title: string;
  line: string;
  href?: string;
}) {
  const content = (
    <>
      <span className="mt-0.5 shrink-0 text-fg-muted [&_svg]:size-4">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block", TYPE.itemTitle)}>{title}</span>
        <span className={cn("block truncate text-fg-muted", TYPE.small)}>
          {line}
        </span>
      </span>
      {href && (
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 self-center text-fg-muted"
        />
      )}
    </>
  );
  const row = "flex items-start gap-3 px-4 py-3";
  return (
    <li className="border-border-muted not-first:border-t">
      {href ? (
        <Link href={href} className={cn(row, "hover:bg-control-hover")}>
          {content}
        </Link>
      ) : (
        <div className={row}>{content}</div>
      )}
    </li>
  );
}
