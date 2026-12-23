import { cookies } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import { TYPE } from "@/components/ui/type";
import { permissionName } from "@/lib/google-permissions";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { GOOGLE_ACCOUNTS, WRONG_ACCOUNT_COOKIE } from "@/server/google/connect";
import { mayManageGoogle } from "@/server/google/guard";
import {
  askForHeldWork,
  loadGoogleStatus,
  type AccountStatus,
} from "@/server/google/status";
import { stoppedWords } from "@/server/google/stopped-words";
import { googleKeyWorks, isGoogleAccount } from "@/server/google/tokens";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../frame";
import { AccountAddresses } from "./account-addresses";
import { GoogleConnection, type AccountRow } from "./google-connection";

// Settings › Chapter › Google connection.
// Google brings the admin back here with `?result=` (app/api/google/callback).
export const instant = false;

type Props = {
  /** None when /settings shows this group first, beside the sub-navigation. */
  searchParams?: Promise<{
    result?: string;
    account?: string;
    waiting?: string;
    missing?: string;
  }>;
};

export default async function GooglePage({ searchParams }: Props) {
  await requireFeature("chapter-setup");
  const db = getDb();
  const access = await getRequestAccess();
  if (!access || !(await mayManageGoogle(db, access))) {
    return <NoPermission />;
  }
  const [status, { timeZone }, query = {}] = await Promise.all([
    loadGoogleStatus(db),
    getChapterSettings(db),
    searchParams,
  ]);
  after(() => askForHeldWork(db, status));
  const day = (d: Date) => formatChapterTime(d, timeZone, "MMM d");
  const rows: AccountRow[] = [
    status.sending,
    status.calendar,
    status.files,
  ].map((a) => ({
    account: a.account,
    address: a.address,
    state: a.state,
    connectedAs: a.connectedAs,
    connectedOn: a.connectedAt ? day(a.connectedAt) : null,
    connectedBy: a.connectedBy,
    endedAt: a.brokenAt
      ? formatChapterTime(a.brokenAt, timeZone, "MMM d 'at' h:mm a")
      : null,
    waiting: a.waiting,
    reconnect: a.missingAccess,
    cantSend: a.cantSend,
    stopped:
      a.stopped && a.state !== "not-working"
        ? stoppedWords(a.stopped, { timeZone, systemAdmin: false })
        : null,
  }));
  const clientStopped = Object.values(status).some(
    (a) => a.stopped?.service === "client",
  );
  const account = isGoogleAccount(query.account) ? query.account : null;
  // Only permissions HQ asks this account for: anyone can make up a link.
  const missing = account
    ? GOOGLE_ACCOUNTS[account].scopes
        .map(permissionName)
        .filter((name) => query.missing?.split(",").includes(name))
    : [];
  // The address that signed in is in a short-lived cookie the callback set,
  // never the URL. A link someone made up has no cookie, so says nothing.
  const signedInAs = z
    .email()
    .max(254)
    .safeParse((await cookies()).get(WRONG_ACCOUNT_COOKIE)?.value);
  const canAddAddress = can(access, "change-chapter-settings");
  return (
    <>
      <GoogleConnection
        rows={rows}
        noneWorks={!googleKeyWorks() || clientStopped}
        canTryAll={googleKeyWorks() && clientStopped}
        canAddAddress={canAddAddress}
        cameBack={
          query.result === "connected" && account
            ? {
                kind: "connected",
                account,
                waiting: Number(query.waiting) || 0,
              }
            : query.result === "wrong-account" && account && signedInAs.success
              ? { kind: "wrong-account", account, signedInAs: signedInAs.data }
              : query.result === "missing-permission" &&
                  account &&
                  missing.length
                ? { kind: "missing-permission", account, missing }
                : query.result === "cancelled"
                  ? { kind: "cancelled" }
                  : query.result === "failed"
                    ? { kind: "failed" }
                    : null
        }
      />
      {canAddAddress ? (
        <AccountAddresses
          accounts={{
            sending: forForm(status.sending),
            calendar: forForm(status.calendar),
            files: forForm(status.files),
          }}
        />
      ) : (
        <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
          You also need Change chapter settings to change these addresses.
        </p>
      )}
    </>
  );
}

const forForm = ({ address, connectedAs, state }: AccountStatus) => ({
  address,
  connectedAs,
  state,
});
