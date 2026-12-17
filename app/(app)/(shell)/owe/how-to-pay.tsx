import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { cn } from "@/lib/utils";

// How to pay: members pay the Treasurer outside HQ. A line under To pay on
// phones and tablets; a facts box in the right column on desktop. The
// chapter's Venmo account joins the facts once HQ keeps one.

export function HowToPayLine({ treasurer }: { treasurer: string | null }) {
  return (
    <p className={cn("mt-2 text-fg-muted lg:hidden", TYPE.small)}>
      {treasurer ? (
        <>
          Pay dues and fees to the Treasurer,{" "}
          <span className="font-semibold text-fg-default">{treasurer}</span>.
        </>
      ) : (
        "Pay dues and fees to the Treasurer."
      )}{" "}
      Payments show here once they&apos;re recorded.
    </p>
  );
}

export function HowToPay({
  owedCents,
  treasurer,
}: {
  owedCents: number;
  treasurer: string | null;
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
      </dl>
      <p className={cn("px-4 pb-3 text-fg-muted", TYPE.small)}>
        Payments show here once they&apos;re recorded.
      </p>
    </section>
  );
}
