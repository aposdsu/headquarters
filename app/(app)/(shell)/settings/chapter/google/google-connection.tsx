"use client";

import { Calendar, Folder, Mail } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { toast } from "sonner";
import { Button, wrapsLabel } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { letsHQ } from "@/lib/google-permissions";
import { cn } from "@/lib/utils";
import type { AccountStatus } from "@/server/google/status";
import type { StoppedWords } from "@/server/google/stopped-words";
import {
  ASK_SYSTEM_ADMIN,
  cannotBeUsed,
  CANT_SEND,
  GOOGLE_PAGE,
  NONE_WORKS,
  UNREADABLE,
  whatStops,
} from "@/server/google/warning";
import { TryNow } from "../../../../_shell/try-now";
import { startGoogleConnect } from "./actions";

// Google connection: HQ's Google accounts, each with its state (never
// connected, connecting, connected, broken, connected as the wrong account),
// and the flashes for Google's return.

type Account = "sending" | "calendar" | "files";

export type AccountRow = {
  account: Account;
  /** The address the account must be signed in as. */
  /** Null until the chapter has set the account's address. */
  address: string | null;
  state: AccountStatus["state"];
  /** The address it's connected as; null while it never was. */
  connectedAs?: string | null;
  /** Connected, but without a permission HQ asks for now. */
  reconnect?: boolean;
  /** That permission is the one to send email. */
  cantSend?: boolean;
  connectedOn: string | null;
  connectedBy: string | null;
  /** "Mar 14 at 9:20 AM": when Google ended HQ's access. */
  endedAt: string | null;
  /** Email or calendar changes held back until it can be used again. */
  waiting: number;
  /** Why Google refuses it, or which limit it's at. */
  stopped?: StoppedWords | null;
};

export type CameBack =
  | { kind: "connected"; account: Account; waiting: number }
  | { kind: "wrong-account"; account: Account; signedInAs: string }
  | { kind: "missing-permission"; account: Account; missing: string[] }
  | { kind: "cancelled" }
  | { kind: "failed" }
  | null;

const SMALL =
  "text-[0.8125rem] leading-4.5 md:text-sm md:leading-5 lg:text-xs lg:leading-4.5";
const ITEM_TITLE =
  "text-[0.9375rem] leading-5 font-semibold md:leading-5.5 lg:text-sm lg:leading-5";

const ABOUT = {
  sending: {
    label: "Sending account",
    does: "Sends HQ's emails and reads bounces.",
    Icon: Mail,
  },
  calendar: {
    label: "Calendar account",
    does: "Keeps the chapter's calendars and shares them.",
    Icon: Calendar,
  },
  files: {
    label: "Files account",
    does: "Uploads files to the chapter's shared files.",
    Icon: Folder,
  },
};

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export function GoogleConnection({
  rows,
  cameBack,
  noneWorks = false,
  canTryAll = false,
  canAddAddress = false,
}: {
  rows: AccountRow[];
  cameBack: CameBack;
  /** No account can be used or connected until the system admin fixes a setting. */
  noneWorks?: boolean;
  /** That setting is one Google can be asked about again. */
  canTryAll?: boolean;
  /** The form for the accounts' addresses is under the box. */
  canAddAddress?: boolean;
}) {
  const router = useRouter();
  // The toast once, then the address loses its `?result=`.
  const toasted = useRef(false);
  useEffect(() => {
    if (cameBack?.kind !== "connected" || toasted.current) return;
    toasted.current = true;
    const { account, waiting } = cameBack;
    toast.success(
      waiting > 0
        ? account === "sending"
          ? `Reconnected. HQ is sending ${plural(waiting, "waiting email", "waiting emails")} now.`
          : `Reconnected. HQ is making ${plural(waiting, "waiting calendar change", "waiting calendar changes")} now.`
        : "Connected.",
    );
    router.replace(GOOGLE_PAGE);
  }, [cameBack, router]);

  return (
    <div className="flex flex-col gap-4">
      <p className={cn(SMALL, "text-fg-muted")}>
        HQ sends email, keeps calendars and uploads files as three of the
        chapter&apos;s Google accounts. Connect each one by signing in as it on
        Google&apos;s screen.
      </p>
      {noneWorks && (
        <Flash
          variant="danger"
          action={canTryAll && <TryNow service="client" />}
        >
          <p className="font-semibold">{NONE_WORKS}</p>
          <p>{ASK_SYSTEM_ADMIN}</p>
        </Flash>
      )}
      {!noneWorks && cameBack?.kind === "wrong-account" && (
        <Flash
          variant="danger"
          action={
            <ConnectForm account={cameBack.account}>
              <ConnectButton size="small">Try again</ConnectButton>
            </ConnectForm>
          }
        >
          You signed in as {cameBack.signedInAs}. Sign in as{" "}
          {rows.find((r) => r.account === cameBack.account)?.address} to connect
          the {cameBack.account} account.
        </Flash>
      )}
      {!noneWorks && cameBack?.kind === "missing-permission" && (
        <Flash
          variant="danger"
          action={
            <ConnectForm account={cameBack.account}>
              <ConnectButton size="small">Try again</ConnectButton>
            </ConnectForm>
          }
        >
          <p>
            {cameBack.missing.length === 1
              ? `The box that lets HQ ${letsHQ(cameBack.missing)} wasn't`
              : `The boxes that let HQ ${letsHQ(cameBack.missing)} weren't`}{" "}
            ticked on Google&apos;s page.
          </p>
          <p>
            Connect the {cameBack.account} account again and tick every box.
          </p>
        </Flash>
      )}
      {!noneWorks && cameBack?.kind === "cancelled" && (
        <Flash variant="attention">
          Google wasn&apos;t connected. Connect it when you&apos;re ready.
        </Flash>
      )}
      {/* Placeholder copy: the design words only the wrong-account and cancelled returns. */}
      {!noneWorks && cameBack?.kind === "failed" && (
        <Flash variant="danger">
          Couldn&apos;t connect to Google. Try again.
        </Flash>
      )}
      <section
        aria-labelledby="google-accounts"
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <h3
          id="google-accounts"
          className="border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold"
        >
          HQ&apos;s Google accounts
        </h3>
        <ul className="@container">
          {rows.map((row) => (
            <AccountItem
              key={row.account}
              row={row}
              noneWorks={noneWorks}
              canAddAddress={canAddAddress}
            />
          ))}
        </ul>
      </section>
    </div>
  );
}

function AccountItem({
  row,
  noneWorks,
  canAddAddress,
}: {
  row: AccountRow;
  noneWorks: boolean;
  canAddAddress: boolean;
}) {
  const { label, does, Icon } = ABOUT[row.account];
  const stops = whatStops(row);
  const words = row.stopped;
  const hasButton =
    !noneWorks &&
    !words &&
    (row.state !== "connected" || row.reconnect) &&
    !!row.address;
  const hasTry = !noneWorks && !!words?.canTry;
  return (
    <li className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 gap-y-2 border-b border-border-muted px-4 py-3 last:border-b-0 lg:grid-cols-[auto_minmax(0,1fr)_auto_auto] lg:items-start @max-[16rem]:grid-cols-[auto_minmax(0,1fr)]">
      <Icon aria-hidden className="mt-0.5 size-4 text-fg-muted" />
      <div className="min-w-0">
        <p className={ITEM_TITLE}>{label}</p>
        <p className={cn(SMALL, "truncate text-fg-muted")}>
          {row.address ??
            (canAddAddress
              ? "No address yet. Add it below."
              : "No address yet.")}
        </p>
        <p className={cn(SMALL, "text-fg-muted")}>{does}</p>
        {row.state === "connected" && (
          <p className={cn(SMALL, "mt-1 text-fg-muted")}>
            {row.cantSend
              ? CANT_SEND
              : row.reconnect
                ? "HQ needs a permission it didn't ask for before."
                : `Connected ${row.connectedOn}${row.connectedBy ? ` by ${row.connectedBy}` : ""}`}
            {row.cantSend && stops && (
              <span className="font-semibold text-danger-fg"> {stops}</span>
            )}
          </p>
        )}
        {words && (
          <>
            <p className={cn(SMALL, "mt-1 text-fg-muted")}>
              {words.line}
              {stops && (
                <>
                  {" "}
                  <span
                    className={cn(
                      "font-semibold",
                      words.label === "Paused"
                        ? "text-attention-fg"
                        : "text-danger-fg",
                    )}
                  >
                    {stops}
                  </span>
                </>
              )}
            </p>
            {words.help && (
              <p className={cn(SMALL, "mt-1 text-fg-muted")}>{words.help}</p>
            )}
          </>
        )}
        {!words && cannotBeUsed(row.state) && (
          <p className={cn(SMALL, "mt-1 text-fg-muted")}>
            {row.state === "broken"
              ? `Google ended HQ's access on ${row.endedAt}.`
              : row.state === "unreadable"
                ? UNREADABLE
                : row.state === "wrong-account" &&
                  `Connected as ${row.connectedAs}, not ${row.address}.`}
            {stops && (
              <>
                {" "}
                <span className="font-semibold text-danger-fg">{stops}</span>
              </>
            )}
          </p>
        )}
      </div>
      {/* Beside the title on phones and tablets, so a broken account shows first. */}
      <div
        className={cn(
          "col-start-3 row-start-1",
          // Under the words when there's no room beside them.
          "@max-[16rem]:col-start-2 @max-[16rem]:row-start-2",
          // Far right when there is no button beside it.
          !hasButton && !hasTry && "lg:col-start-4 lg:justify-self-end",
        )}
      >
        {words ? (
          <StatusLabel
            variant={words.label === "Paused" ? "attention" : "danger"}
          >
            {words.label}
          </StatusLabel>
        ) : row.state === "connected" && row.cantSend ? (
          <StatusLabel variant="danger">Needs reconnecting</StatusLabel>
        ) : row.state === "connected" && row.reconnect ? (
          <StatusLabel variant="attention">Needs reconnecting</StatusLabel>
        ) : row.state === "connected" ? (
          <StatusLabel variant="success">Connected</StatusLabel>
        ) : row.state === "broken" || row.state === "unreadable" ? (
          <StatusLabel variant="danger">Disconnected</StatusLabel>
        ) : row.state === "not-working" ? (
          <StatusLabel variant="danger">Not working</StatusLabel>
        ) : row.state === "wrong-account" ? (
          <StatusLabel variant="danger">Wrong account</StatusLabel>
        ) : (
          <StatusLabel>
            {row.address ? "Not connected" : "Not set up"}
          </StatusLabel>
        )}
      </div>
      {hasTry && (
        <div className="col-span-2 col-start-2 row-start-2 md:justify-self-start lg:col-span-1 lg:col-start-4 lg:row-start-1 @max-[16rem]:col-span-1 @max-[16rem]:col-start-2 @max-[16rem]:row-start-3">
          <TryNow service={row.account} />
        </div>
      )}
      {hasButton && (
        <ConnectForm
          account={row.account}
          className="col-span-2 col-start-2 row-start-2 md:justify-self-start lg:col-span-1 lg:col-start-4 lg:row-start-1 @max-[16rem]:col-span-1 @max-[16rem]:col-start-2 @max-[16rem]:row-start-3"
        >
          <ConnectButton className={cn(wrapsLabel, "w-full md:w-auto")}>
            {row.state === "never" ? "Continue with Google" : "Reconnect"}
          </ConnectButton>
        </ConnectForm>
      )}
    </li>
  );
}

function ConnectForm({
  account,
  className,
  children,
}: {
  account: Account;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <form action={startGoogleConnect} className={className}>
      <input type="hidden" name="account" value={account} />
      {children}
    </form>
  );
}

/** Google's G, in its own colors, as Google's branding asks. */
function GoogleG() {
  return (
    <svg aria-hidden viewBox="0 0 18 18">
      <path
        fill="#4285F4"
        d="M17.64 9.2c0-.64-.06-1.25-.16-1.84H9v3.48h4.84a4.14 4.14 0 0 1-1.8 2.72v2.26h2.92c1.7-1.57 2.68-3.88 2.68-6.62z"
      />
      <path
        fill="#34A853"
        d="M9 18c2.43 0 4.47-.8 5.96-2.18l-2.92-2.26c-.8.54-1.84.86-3.04.86-2.34 0-4.32-1.58-5.03-3.7H.96v2.33A9 9 0 0 0 9 18z"
      />
      <path
        fill="#FBBC05"
        d="M3.97 10.72A5.4 5.4 0 0 1 3.68 9c0-.6.1-1.18.29-1.72V4.95H.96A9 9 0 0 0 0 9c0 1.45.35 2.83.96 4.05l3.01-2.33z"
      />
      <path
        fill="#EA4335"
        d="M9 3.58c1.32 0 2.5.45 3.44 1.35l2.58-2.58C13.46.89 11.43 0 9 0A9 9 0 0 0 .96 4.95l3.01 2.33C4.68 5.16 6.66 3.58 9 3.58z"
      />
    </svg>
  );
}

/** "Continue with Google" or "Reconnect", disabled and "Connecting…" while Google's screen opens. */
function ConnectButton({
  children,
  ...props
}: React.ComponentProps<typeof Button>) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" busy={pending} {...props}>
      {!pending && <GoogleG />}
      {pending ? "Connecting…" : children}
    </Button>
  );
}
