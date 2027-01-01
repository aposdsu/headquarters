import { Reply, Send, Users } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { RICH_TEXT } from "@/components/rich-text-style";
import { MemberAvatar } from "@/components/ui/avatar";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { sanitizeRichText } from "@/lib/rich-text";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { nextTryAt } from "@/server/google/stopped-words";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { getGroupEmail } from "@/server/group-email";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../_shell/page-frame";
import { Box, DetailGrid, MutedRow, plural } from "../../groups/parts";
import { Fact } from "../parts";
import { RefreshWhileSending } from "./refresh";

// One group email: who it went to, how far sending has got, the message as
// written, and who was skipped when it was sent.
export const instant = false;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What a skipped member's email is like now. */
const SKIPPED = {
  bounces: { variant: "danger", label: "Email bounces" },
  "no-email": { variant: "default", label: "No email" },
  works: { variant: "success", label: "Address corrected" },
} as const;

export default async function GroupEmailDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireFeature("group-email");
  const access = await getRequestAccess();
  // Without the permission an email is as good as not there: its subject
  // and audience aren't the member's to see.
  if (!access || !can(access, "email-a-group")) notFound();
  const [{ id }, { changed }] = await Promise.all([params, searchParams]);
  if (!UUID.test(id)) notFound();
  const db = getDb();
  const [email, { timeZone }] = await Promise.all([
    getGroupEmail(db, access, id),
    getChapterSettings(db),
  ]);
  if (!email) notFound();

  const sending = email.sending;
  const stillBounces = email.skipped.some((m) => m.now === "bounces");
  const gone = email.skippedCount - email.skipped.length;
  const left = Math.max(0, email.recipients - email.sent);
  const sentAt = formatChapterTime(
    email.sentAt,
    timeZone,
    "EEE, MMM d 'at' h:mm a",
  );
  const paused = email.heldUntil !== null;
  const nextTry = email.heldUntil && nextTryAt(email.heldUntil, timeZone);

  return (
    <Page
      title={email.subject}
      width="list"
      sub={
        <>
          {email.sentBy && (
            <>
              Sent by{" "}
              <span className="font-semibold text-fg-default">
                {email.sentBy.name}
              </span>
              {" · "}
            </>
          )}
          {sentAt}
        </>
      }
    >
      {sending && !nextTry && !email.cantSend && <RefreshWhileSending />}
      <DetailGrid
        head={
          <>
            <span>
              {sending ? (
                <StatusLabel variant="attention">Sending</StatusLabel>
              ) : (
                <StatusLabel variant="success">Sent</StatusLabel>
              )}
            </span>
            {changed && (
              <Flash variant="attention" className="mt-3">
                <p className="font-semibold">Your first try did go out.</p>
                <p>What you changed after it wasn&apos;t sent.</p>
              </Flash>
            )}
            {sending && paused && (
              <Flash variant="attention" className="mt-3">
                <p className="font-semibold">
                  Gmail&apos;s sending limit is reached.
                </p>
                <p>
                  {nextTry
                    ? `The app tries again at ${nextTry}`
                    : "The app is trying again now"}
                  , and sends the other {left} once Gmail takes them. Nobody
                  gets a second copy.
                </p>
              </Flash>
            )}
            {sending && !paused && email.cantSend && (
              <Flash variant="attention" className="mt-3">
                <p className="font-semibold">
                  The app can&apos;t reach Gmail right now.
                </p>
                <p>
                  It keeps trying and sends the rest once email works again.
                  Admins see this on the System page.
                </p>
              </Flash>
            )}
          </>
        }
        side={
          <div>
            <ul className="rounded-md border border-border-default bg-canvas">
              <Fact icon={Users}>
                <p>To {email.to}</p>
                <p className={cn("text-fg-muted", TYPE.small)}>
                  {plural(email.recipients + email.skippedCount, "member")}
                </p>
              </Fact>
              <Fact icon={Send}>
                {sending ? (
                  <>
                    <p className="tabular-nums">
                      {email.sent} of {email.recipients} sent
                    </p>
                    <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-progress-track">
                      <div
                        className="h-full bg-accent-emphasis"
                        style={{
                          width: `${Math.min(100, (email.sent / Math.max(1, email.recipients)) * 100)}%`,
                        }}
                      />
                    </div>
                    {!paused && !email.cantSend && (
                      <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                        Sending continues if you leave this page.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="tabular-nums">{email.sent} sent</p>
                )}
                {email.skippedCount > 0 && (
                  <p className={cn("text-danger-fg", TYPE.small)}>
                    {email.skippedCount} skipped
                  </p>
                )}
              </Fact>
              {email.replyTo && (
                <Fact icon={Reply}>
                  <p className="break-all">Replies go to {email.replyTo}</p>
                </Fact>
              )}
            </ul>
            <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
              Addresses that bounce after sending are marked in Membership
              within the hour.
            </p>
          </div>
        }
        main={
          <>
            <section>
              <h2 className={cn(TYPE.sectionTitle, "mb-2")}>Message</h2>
              <div
                className={cn(
                  "rounded-md border border-border-default bg-canvas p-4",
                  RICH_TEXT,
                )}
                dangerouslySetInnerHTML={{
                  __html: sanitizeRichText(email.body),
                }}
              />
            </section>
            {email.skipped.length > 0 && (
              <Box title="Skipped" count={email.skipped.length}>
                <MutedRow>
                  <span className={TYPE.small}>
                    {email.skipped.some((m) => m.reason === "no-email")
                      ? "The app didn't send to these members."
                      : "Their email bounces, so the app didn't send to them."}{" "}
                    Once their address works, email them yourself.
                  </span>
                </MutedRow>
                {email.skipped.map((m) => (
                  <li
                    key={m.memberId}
                    className="flex gap-3 border-t border-border-muted px-4 py-3"
                  >
                    <MemberAvatar
                      initials={m.initials}
                      photoUrl={m.photoUrl}
                      size={32}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cn(TYPE.itemTitle, "min-w-20 flex-1")}>
                          {m.name}
                        </span>
                        <StatusLabel variant={SKIPPED[m.now].variant}>
                          {SKIPPED[m.now].label}
                        </StatusLabel>
                      </div>
                      {m.email && (
                        <p
                          className={cn("break-all text-fg-muted", TYPE.small)}
                        >
                          {m.email}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
                {gone > 0 && (
                  <MutedRow>
                    <span className={TYPE.small}>
                      {gone === 1
                        ? "1 more was skipped, and has left the chapter since."
                        : `${gone} more were skipped, and have left the chapter since.`}
                    </span>
                  </MutedRow>
                )}
                {can(access, "manage-the-roster") && stillBounces && (
                  <li className="border-t border-border-muted">
                    <Link
                      href="/members/manage"
                      className="flex min-h-11 items-center px-4 text-link focus-inside"
                    >
                      Correct them in Membership
                    </Link>
                  </li>
                )}
              </Box>
            )}
          </>
        }
      />
    </Page>
  );
}
