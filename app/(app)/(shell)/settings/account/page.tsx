import { ChevronRight, Mail, RectangleEllipsis } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { smallText } from "@/components/ui/input-field";
import { cn } from "@/lib/utils";
import { getAccountSettings } from "@/server/account-settings";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// Settings › You › Account (DESIGN.md › Member settings › Account): the
// "Email and password" box. Google sign-in (#46) and two-step sign-in (#38,
// #47) add their boxes with their tickets.
export const instant = false;

const itemTitle =
  "block text-[15px] leading-5 font-semibold md:leading-[22px] lg:text-sm lg:leading-5";

export default async function AccountPage() {
  const actor = await getRequestActor();
  const db = getDb();
  const [account, { timeZone }] = await Promise.all([
    actor ? getAccountSettings(db, actor.memberId) : null,
    getChapterSettings(db),
  ]);
  if (!account) return null;
  const changed = account.passwordChangedAt
    ? `Changed ${formatChapterTime(account.passwordChangedAt, timeZone, "MMM d")}`
    : "Set when you joined";
  return (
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
        {/* Change email is its own ticket, so the row isn't a link yet. */}
        <Row icon={<Mail aria-hidden />} title="Email" line={account.email} />
        <Row
          icon={<RectangleEllipsis aria-hidden />}
          title="Password"
          line={changed}
          href="/settings/account/password"
        />
      </ul>
    </section>
  );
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
        <span className={itemTitle}>{title}</span>
        <span className={cn("block truncate text-fg-muted", smallText)}>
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
