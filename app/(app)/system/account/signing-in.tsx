import { KeyRound, List, Lock, Mail } from "lucide-react";
import type { ReactNode } from "react";
import { TYPE } from "@/components/ui/type";
import { BACKUP_CODE_COUNT } from "@/lib/two-step";
import { cn } from "@/lib/utils";
import { ChangeEmail } from "./change-email";
import { RowButton } from "./row-button";

// Your account's "Signing in" box: a row each for the email, the password,
// two-step sign-in and backup codes, with what changes each on the right.

export function SigningIn({
  email,
  passwordChanged,
  codesLeft,
  pendingEmail,
  confirmedUntil,
}: {
  email: string;
  /** "Changed Aug 24, 2026", or null when that isn't known. */
  passwordChanged: string | null;
  codesLeft: number;
  /** The address a change is waiting on, until its link is opened. */
  pendingEmail: string | null;
  /** Until when this session skips Confirm your identity, if it does now. */
  confirmedUntil: string | null;
}) {
  return (
    <section
      aria-labelledby="signing-in"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <h3
        id="signing-in"
        className="border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold"
      >
        Sign-in
      </h3>
      <ul>
        {/* Another system admin's changes by removing and adding them. */}
        <Row
          icon={<Mail aria-hidden />}
          title="Email"
          line={email}
          note={
            pendingEmail
              ? `Changes to ${pendingEmail} once you open the link we sent there.`
              : undefined
          }
          custom={<ChangeEmail confirmedUntil={confirmedUntil} />}
        />
        <Row
          icon={<Lock aria-hidden />}
          title="Password"
          line={passwordChanged ?? ""}
          action={{
            label: "Change password",
            href: "/system/account/password",
          }}
        />
        {/* Always on for system admins, so there's no Turn off. */}
        <Row
          icon={<KeyRound aria-hidden />}
          title="Two-step sign-in"
          line="On, with an authenticator app"
          action={{
            label: "Set up again",
            href: "/system/account/two-step",
          }}
        />
        <Row
          icon={<List aria-hidden />}
          title="Backup codes"
          line={`${codesLeft} of ${BACKUP_CODE_COUNT} left`}
          action={{
            label: "Get new codes",
            href: "/system/account/codes",
          }}
        />
      </ul>
    </section>
  );
}

function Row({
  icon,
  title,
  line,
  note,
  action,
  custom,
}: {
  icon: ReactNode;
  title: string;
  line: string;
  /** A second small line, such as a change that's waiting. */
  note?: string;
  action?: { label: string; href: string };
  /** A button of its own, in place of one that opens a page. */
  custom?: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-2 border-border-muted px-4 py-3 not-first:border-t md:flex-nowrap md:items-center">
      <span className="mt-0.5 shrink-0 text-fg-muted md:mt-0 [&_svg]:size-4">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn("block", TYPE.itemTitle)}>{title}</span>
        {line && (
          <span className={cn("block wrap-anywhere text-fg-muted", TYPE.small)}>
            {line}
          </span>
        )}
        {note && (
          <span className={cn("block wrap-anywhere text-fg-muted", TYPE.small)}>
            {note}
          </span>
        )}
      </span>
      {custom && (
        <div className="basis-full pl-7 md:basis-auto md:pl-0">{custom}</div>
      )}
      {action && (
        // Under the text on phones, lined up with it; on the right otherwise.
        <div className="basis-full pl-7 md:basis-auto md:pl-0">
          <RowButton {...action} />
        </div>
      )}
    </li>
  );
}
