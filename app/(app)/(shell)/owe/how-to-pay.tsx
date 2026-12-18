import { CodeToCopy } from "@/components/codes";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { cn } from "@/lib/utils";

// How to pay: members pay the Treasurer outside HQ, saying what each
// payment is for, since each is recorded against one charge. A line under To
// pay on phones and tablets; a facts box in the right column on desktop, with
// the chapter's Venmo account when it has one.

/** Said while a late fee is owed: paying the dues doesn't pay it. */
const LATE_FEE =
  "A late fee is paid on its own: paying the dues doesn't cover it.";

export function HowToPayLine({
  treasurer,
  lateFee,
}: {
  treasurer: string | null;
  /** Whether a late fee is still to pay. */
  lateFee: boolean;
}) {
  return (
    <p className={cn("mt-2 text-fg-muted lg:hidden", TYPE.small)}>
      {treasurer ? (
        <>
          Pay dues and fees to the Treasurer,{" "}
          <span className="font-semibold text-fg-default">{treasurer}</span>,
          and say what each payment is for.
        </>
      ) : (
        "Pay dues and fees to the Treasurer, and say what each payment is for."
      )}{" "}
      {lateFee && `${LATE_FEE} `}
      Payments show here once they&apos;re recorded.
    </p>
  );
}

export function HowToPay({
  owedCents,
  treasurer,
  lateFee,
  venmo,
}: {
  owedCents: number;
  treasurer: string | null;
  /** Whether a late fee is still to pay. */
  lateFee: boolean;
  venmo: string | null;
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
        How to pay
      </h2>
      <dl className="px-4 py-2">
        <div className="flex justify-between gap-2 py-1">
          <dt className="text-fg-muted">Total</dt>
          <dd className="font-semibold tabular-nums">{money(owedCents)}</dd>
        </div>
        {treasurer && (
          <div className="flex justify-between gap-2 py-1">
            <dt className="text-fg-muted">Pay to</dt>
            <dd>{treasurer}</dd>
          </div>
        )}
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
        Say what each payment is for. {lateFee && `${LATE_FEE} `}
        Payments show here once they&apos;re recorded.
      </p>
    </section>
  );
}
