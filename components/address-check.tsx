"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import type { AddressToCheck } from "@/server/members/address-check";

type Question = {
  people: AddressToCheck[];
  answer: (checked: boolean) => void;
};

/**
 * Asks whoever lets someone change permissions to check their address first,
 * when that person has no account yet and someone else corrected it.
 *
 * `ask` shows the question and answers whether they checked. `withCheck` sends
 * a save, asks if it needs to, and sends it again with the addresses they
 * checked, as often as one is corrected meanwhile; null when they went back.
 * The form shows `question` somewhere.
 */
export function useAddressCheck(): {
  ask: (people: AddressToCheck[]) => Promise<boolean>;
  withCheck: <R extends ActionResult<unknown>>(
    send: (checked: AddressToCheck[]) => Promise<R>,
  ) => Promise<R | null>;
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

  async function withCheck<R extends ActionResult<unknown>>(
    send: (checked: AddressToCheck[]) => Promise<R>,
  ) {
    const checked: AddressToCheck[] = [];
    for (;;) {
      const result = await send(checked);
      if (result.ok || result.error !== "invalid-input" || !result.check) {
        return result;
      }
      if (!(await ask(result.check))) return null;
      checked.push(...result.check);
    }
  }

  const one = asking?.people.length === 1;
  const question = (
    <Dialog
      open={asking !== null}
      onOpenChange={(open) => !open && asking?.answer(false)}
    >
      {asking && (
        <DialogContent
          // Going back is one of its two answers, with nothing to discard.
          changed={false}
          title={
            one
              ? `Is this ${asking.people[0]!.name}'s email?`
              : "Are these their emails?"
          }
          description={
            one
              ? `${asking.people[0]!.firstName} hasn't made an account yet. Whoever opens the invitation sent to this address will be able to change permissions, so check it with ${asking.people[0]!.firstName} in person or by phone first.`
              : "They haven't made accounts yet. Whoever opens the invitations sent to these addresses will be able to change permissions, so check each one in person or by phone first."
          }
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
          <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
            If it&apos;s wrong, go back and change it in Membership, under
            Invitations.
          </p>
        </DialogContent>
      )}
    </Dialog>
  );
  return { ask, withCheck, question };
}
