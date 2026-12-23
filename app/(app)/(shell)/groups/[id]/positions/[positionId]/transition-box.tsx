import Link from "next/link";
import { StatusLabel } from "@/components/ui/status-label";
import {
  accountSteps,
  stepRecord,
  type Transition,
} from "@/server/transitions";
import { Box } from "../../../parts";
import {
  completeWords,
  sideLine,
  sides,
} from "../../../../tasks/[id]/transition";
import { CompleteForThem } from "../../../../tasks/[id]/transition-parts";

// A position's transition to next term, on its page: where it stands, a link
// to its task, and "Complete it for them" for admins and the executive board.

const LABEL = {
  "not-started": { variant: "default", text: "Not started" },
  "in-progress": { variant: "default", text: "In progress" },
  "due-soon": { variant: "attention", text: "Due soon" },
  done: { variant: "done", text: "Done" },
  closed: { variant: "done", text: "Closed" },
} as const;

export function TransitionBox({
  transition: h,
  canComplete,
  timeZone,
}: {
  transition: Transition;
  canComplete: boolean;
  timeZone: string;
}) {
  const label = LABEL[h.state];
  const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
  const steps = accountSteps(h.people);
  const rows = [
    h.position.accountEmail &&
      `Account steps · ${steps.filter((s) => stepRecord((r) => h.steps[r], s)).length} of ${steps.length} done`,
    ...sides(h).map(
      (s) =>
        `${s === "outgoing" ? "Outgoing" : "Incoming"} · ${lower(sideLine(h, s, timeZone).text)}`,
    ),
  ].filter((r): r is string => Boolean(r));
  const open = h.state !== "done" && h.state !== "closed";
  return (
    <Box
      title={`Hand-over to ${h.to.name}`}
      aside={<StatusLabel variant={label.variant}>{label.text}</StatusLabel>}
    >
      {rows.map((r) => (
        <li
          key={r}
          className="flex min-h-11 items-center border-t border-border-muted px-4 py-2 first:border-0"
        >
          {r}
        </li>
      ))}
      <li className="border-t border-border-muted">
        <Link
          href={`/tasks/${h.taskId}`}
          className="flex min-h-11 w-full items-center px-4 text-link focus-inside hover:bg-control-hover"
        >
          Open the hand-over task
        </Link>
      </li>
      {open && canComplete && (
        <li className="border-t border-border-muted px-4 py-3">
          <CompleteForThem
            transitionId={h.id}
            invisible={false}
            {...completeWords(h)}
          />
        </li>
      )}
    </Box>
  );
}
