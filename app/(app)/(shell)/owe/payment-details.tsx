import { CodeToCopy } from "@/components/codes";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { cn } from "@/lib/utils";

// The box beside What I owe on desktop and above it on phones and tablets.
// Members pay the Treasurer outside HQ, so Payment details is the only place that
// says where the money goes.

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
    <section
      aria-labelledby="how-to-pay"
      className="rounded-md border border-border-default bg-canvas"
    >
      <h2
        id="how-to-pay"
        className={cn(
          "border-b border-border-default px-4 py-3",
          TYPE.sectionTitle,
        )}
      >
        Payment details
      </h2>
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
    </section>
  );
}
