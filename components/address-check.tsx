"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import type { AddressToCheck } from "@/server/members/address-check";

/** What an action refused with, for a form to say instead of "Try again". */
export const refusalText = (result: ActionResult<unknown>) =>
  !result.ok && result.error === "invalid-input"
    ? result.fieldErrors[""]?.[0]
    : undefined;

type Question = {
  people: AddressToCheck[];
  answer: (checked: boolean) => void;
};

/**
 * Asks whoever lets someone change permissions to check their address first,
 * when that person has no account yet and someone else corrected it.
 *
 * `ask` shows the question and answers whether they checked. `withCheck` sends
 * a save, asks if it needs to, and sends it again; null when they went back.
 * The form shows `question` somewhere.
 */
export function useAddressCheck(): {
  ask: (people: AddressToCheck[]) => Promise<boolean>;
  withCheck: <T>(
    send: (checked: boolean) => Promise<ActionResult<T>>,
  ) => Promise<ActionResult<T> | null>;
  question: ReactNode;
} {
  const [asking, setAsking] = useState<Question | null>(null);

  const ask = (people: AddressToCheck[]) =>
    new Promise<boolean>((resolve) =>
      setAsking({
        people,
        answer: (checked) => {
          setAsking(null);
          resolve(checked);
        },
      }),
    );

  async function withCheck<T>(
    send: (checked: boolean) => Promise<ActionResult<T>>,
  ) {
    const result = await send(false);
    if (result.ok || result.error !== "invalid-input" || !result.check) {
      return result;
    }
    return (await ask(result.check)) ? send(true) : null;
  }

  const one = asking?.people.length === 1;
  // Placeholder copy throughout, not yet worded by the designer.
  const question = (
    <Dialog
      open={asking !== null}
      onOpenChange={(open) => !open && asking?.answer(false)}
    >
      {asking && (
        <DialogContent
          title={
            one
              ? `Is this ${asking.people[0]!.name}'s email?`
              : "Are these their emails?"
          }
          description={`${one ? "They haven't" : "These people haven't"} made an account yet, and this lets them change permissions. Whoever opens the invitation sent to the address makes the account, so check it with them first.`}
          footer={
            <>
              <DialogClose asChild>
                <Button>Go back</Button>
              </DialogClose>
              <Button
                type="button"
                variant="primary"
                onClick={() => asking.answer(true)}
              >
                {one ? "It's right, save" : "They're right, save"}
              </Button>
            </>
          }
        >
          <ul className="divide-y divide-border-muted overflow-hidden rounded-md border border-border-default">
            {asking.people.map((p) => (
              <li key={p.memberId} className="px-4 py-3">
                <p className={TYPE.itemTitle}>{p.name}</p>
                <p className="break-words">{p.email}</p>
                <p className={cn("text-fg-muted", TYPE.small)}>
                  Changed by {p.correctedBy}
                </p>
              </li>
            ))}
          </ul>
        </DialogContent>
      )}
    </Dialog>
  );
  return { ask, withCheck, question };
}
