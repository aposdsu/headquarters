import { cn } from "@/lib/utils";
import { TYPE } from "./type";

// The step indicator, above the page title of a task done in steps: "Step 2
// of 4" (or "Section 1 of 3" in a form) and a segment for each step. The segments are for sight only; the
// words say it.

export function StepIndicator({
  step,
  steps,
  unit = "Step",
  className,
}: {
  /** The current step, counting from 1. */
  step: number;
  steps: number;
  /** What a step is called. */
  unit?: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <p className={cn("text-fg-muted", TYPE.small)}>
        {unit} {step} of {steps}
      </p>
      <div aria-hidden className="mt-2 flex gap-1">
        {Array.from({ length: steps }, (_, i) => (
          <span
            key={i}
            className={cn(
              "h-1 flex-1 rounded-full",
              i < step ? "bg-accent-emphasis" : "bg-progress-track",
            )}
          />
        ))}
      </div>
    </div>
  );
}
