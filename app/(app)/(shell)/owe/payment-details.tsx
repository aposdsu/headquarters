import type { ReactNode } from "react";
import { CodeToCopy } from "@/components/codes";
import { TYPE } from "@/components/ui/type";
import { dueDay, dueLabel, dueNow } from "@/lib/due-label";
import { money } from "@/lib/money";
import { dayDate } from "@/lib/term-dates";
import { cn } from "@/lib/utils";
import type { Charge } from "@/server/dues";

// The boxes beside What I owe on desktop and above it on phones and tablets.
// Members pay the Treasurer outside HQ, so How to pay is the only place that
// says where the money goes.

function Box({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="rounded-md border border-border-default bg-canvas"
    >
      <h2
        id={id}
        className={cn(
          "border-b border-border-default px-4 py-3",
          TYPE.sectionTitle,
        )}
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * What's owed in dues and fees, who to pay and the chapter's Venmo account
 * when it has one. Store orders aren't counted: each is paid from its own
 * page with its own note.
 */
export function HowToPay({
  owedCents,
  treasurer,
  venmo,
  lateFee,
  storeOrder,
}: {
  owedCents: number;
  /** Who holds the Treasurer position, or null while nobody does. */
  treasurer: string | null;
  venmo: string | null;
  /** Whether a late fee is still to pay. */
  lateFee: boolean;
  /** Whether a store order is still to pay. */
  storeOrder: boolean;
}) {
  return (
    <Box id="how-to-pay" title="How to pay">
      <dl className="px-4 py-2">
        <div className="flex justify-between gap-2 py-1">
          <dt className="text-fg-muted">Dues and fees</dt>
          <dd className="font-semibold tabular-nums">{money(owedCents)}</dd>
        </div>
        <div className="flex justify-between gap-2 py-1">
          <dt className="text-fg-muted">Pay to</dt>
          <dd>{treasurer ?? "The Treasurer"}</dd>
        </div>
        {venmo && (
          <div className="flex items-center justify-between gap-2 py-1">
            <dt className="text-fg-muted">Venmo</dt>
            <dd>
              <CodeToCopy code={venmo} label="Copy Venmo account" />
            </dd>
          </div>
        )}
      </dl>
      <p className={cn("px-4 pb-3 text-fg-muted", TYPE.small)}>
        Say what each payment is for.{" "}
        {lateFee &&
          "A late fee is paid on its own: paying the dues doesn't cover it. "}
        Payments show here once they&apos;re recorded.
        {storeOrder && " Pay for a store order from its own page."}
      </p>
    </Box>
  );
}

/**
 * When each of these charges is due, in the order To pay lists them. A late fee
 * is named with the term of its dues, since two terms' can be owed at once.
 */
export function DueDates({
  charges,
  today,
}: {
  charges: Pick<
    Charge,
    "kind" | "id" | "name" | "dueOn" | "addedOn" | "forDues"
  >[];
  today: string;
}) {
  return (
    <Box id="due-dates" title="Due dates">
      <dl className="px-4 py-2">
        {charges.map((c) => (
          <div
            key={`${c.kind}-${c.id}`}
            className="flex justify-between gap-2 py-1"
          >
            <dt className="min-w-0 break-words text-fg-muted">
              {c.forDues
                ? `${c.name}, ${c.forDues.replace(/ dues$/, "")}`
                : c.name}
            </dt>
            <dd className="shrink-0 tabular-nums">
              {dueNow(c, today) ? (
                "Now"
              ) : dueLabel(dueDay(c), today) === "Overdue" ? (
                <span className="font-semibold text-danger-fg">Overdue</span>
              ) : (
                dayDate(dueDay(c))
              )}
            </dd>
          </div>
        ))}
      </dl>
    </Box>
  );
}
