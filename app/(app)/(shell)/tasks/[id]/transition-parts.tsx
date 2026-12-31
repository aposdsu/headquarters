"use client";

import { UserCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { RefusalFlash, refusalOf, toastRefusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn, within15s, couldnt } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import type { AccountStep } from "@/server/transitions";
import { ActionBar } from "@/components/ui/details-panel";
import { actionBar, actionBarButton, sideButton } from "../../groups/parts";
import { completeForThem, markStep, tickOff } from "../actions";

// The transition task's controls: the incoming holders' account steps, each
// side's "Tick off my part", and "Complete it for them" for admins and the
// executive board.

const FAILED = "save the step";
const FAILED_FINISH = "finish the hand-over";
const CLOSED = "This hand-over has closed, so it can't be changed.";

/** Shows a refusal's words, or the general failure. */
function failed(result: ActionResult<unknown>, general = FAILED) {
  if (result.ok) return;
  if (refusalOf(result)) toastRefusal(result, couldnt(general, null));
  else if (result.error === "closed") toast.error(CLOSED);
  else if (result.error === "invalid-input") {
    toast.error(
      Object.values(result.fieldErrors).flat()[0] ?? couldnt(general, null),
    );
  } else toast.error(couldnt(general, null));
}

export type StepRow = {
  step: AccountStep;
  title: string;
  /** What to do, or "Done by Grace Liu, Mar 20" once done. */
  description: string;
  done: boolean;
};

/** The position account's steps: ticked by an incoming holder, read only for everyone else. */
export function AccountSteps({
  transitionId,
  steps,
  editable,
}: {
  transitionId: string;
  steps: StepRow[];
  editable: boolean;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  async function change(row: StepRow, done: boolean) {
    setBusy(row.step);
    try {
      failed(await within15s(markStep({ transitionId, step: row.step, done })));
    } catch (error) {
      toast.error(couldnt(FAILED, error));
    }
    setBusy(null);
  }

  return steps.map((row) => (
    <li key={row.step} className="border-t border-border-muted">
      <CheckboxRow
        checked={row.done}
        disabled={!editable || busy !== null}
        onCheckedChange={(done) => void change(row, done)}
        detail={row.description}
        className="py-3 pr-3 pl-4"
      >
        <span className={TYPE.itemTitle}>{row.title}</span>
      </CheckboxRow>
    </li>
  ));
}

/**
 * A holder's primary action: green "Tick off my part", disabled for an
 * incoming holder until the account steps are done, or once their side is
 * ticked, what it's waiting for.
 */
export function TickOff({
  transitionId,
  waitingLine,
  first,
}: {
  transitionId: string;
  /** Set once their side is ticked: "You ticked it off. Waiting for Grace Liu." */
  waitingLine: string | null;
  /** What an incoming holder does before they can tick: the account steps. */
  first: string | null;
}) {
  const [busy, setBusy] = useState(false);

  async function tick() {
    setBusy(true);
    try {
      failed(await within15s(tickOff({ transitionId })));
    } catch (error) {
      toast.error(couldnt(FAILED, error));
    }
    setBusy(false);
  }

  return (
    <ActionBar
      className={cn(actionBar, "gap-3 max-lg:flex-wrap lg:flex lg:flex-col")}
    >
      {waitingLine ? (
        <p className={cn("max-lg:flex-1", TYPE.body)}>{waitingLine}</p>
      ) : (
        <>
          <Button
            variant="primary"
            className={actionBarButton}
            busy={busy}
            disabled={first !== null}
            onClick={() => void tick()}
          >
            Complete my part
          </Button>
          {first && <p className={cn("text-fg-muted", TYPE.small)}>{first}</p>}
        </>
      )}
    </ActionBar>
  );
}

/** "Complete it for them", with its confirmation, for admins and the executive board. */
export function CompleteForThem({
  transitionId,
  title,
  description,
  warning,
  invisible = true,
}: {
  transitionId: string;
  /** "Complete the transition without Maya Chen?" */
  title: string;
  description: string;
  /** The attention flash while the account steps aren't all done. */
  warning: string | null;
  /** Invisible under the task's action; a default button on the position's page. */
  invisible?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  function toggle(next: boolean) {
    setRefused(null);
    setOpen(next);
  }

  async function complete() {
    setBusy(true);
    setRefused(null);
    try {
      const result = await within15s(completeForThem({ transitionId }));
      if (result.ok) setOpen(false);
      else if (refusalOf(result)) setRefused(refusalOf(result));
      else failed(result, FAILED_FINISH);
    } catch (error) {
      toast.error(couldnt(FAILED_FINISH, error));
    }
    setBusy(false);
  }

  return (
    <>
      <Button
        className={invisible ? sideButton : undefined}
        onClick={() => toggle(true)}
      >
        <UserCheck aria-hidden />
        Complete it for them
      </Button>
      <Dialog open={open} onOpenChange={(o) => !busy && toggle(o)}>
        <DialogContent
          title={title}
          description={description}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={busy}
                onClick={() => void complete()}
              >
                Complete hand-over
              </Button>
            </>
          }
        >
          {warning && <Flash variant="attention">{warning}</Flash>}
          <RefusalFlash className="mt-3">{refused}</RefusalFlash>
        </DialogContent>
      </Dialog>
    </>
  );
}
