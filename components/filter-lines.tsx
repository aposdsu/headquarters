import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/**
 * One filter, on two lines so no word breaks in the middle: the column with
 * the x at its end, then the condition and the value, half each. A condition
 * that needs no value takes the whole line.
 */
export function FilterLines({
  column,
  condition,
  value,
  onRemove,
}: {
  column: ReactNode;
  condition: ReactNode;
  value: ReactNode;
  onRemove: () => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">{column}</div>
        <Button
          variant="invisible"
          size="icon"
          aria-label="Remove this filter"
          onClick={onRemove}
        >
          <X aria-hidden />
        </Button>
      </div>
      <div className="grid auto-cols-fr grid-flow-col items-center gap-2">
        {condition}
        {value}
      </div>
    </div>
  );
}
