"use client";

import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent } from "@/components/ui/dialog";
import { useMessages } from "../context";
import { firstName } from "../words";
import { useBlocking } from "./use-blocked";

/** "Block Jordan Lee?", with what it does. */
export function BlockQuestion({
  chatId,
  memberId,
}: {
  chatId: string;
  memberId: string;
}) {
  const { nameOf, nav } = useMessages();
  const name = nameOf(memberId, chatId);
  const first = firstName(name);
  const { block, saving } = useBlocking(memberId, name);
  return (
    <DialogContent
      title={`Block ${name}?`}
      changed={false}
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={saving}>Cancel</Button>
          </DialogClose>
          <Button
            variant="danger"
            busy={saving}
            onClick={async () => {
              if (await block()) nav.closeSheet();
            }}
          >
            Block
          </Button>
        </>
      }
    >
      <ul className="flex list-disc flex-col gap-1 pl-5">
        <li>{`${first} can't message you or add you to a group.`}</li>
        <li>{`In groups you're both in, ${first}'s messages are hidden from you.`}</li>
        <li>{`${first} isn't told, and you can unblock at any time.`}</li>
      </ul>
      <p className="mt-3">
        You still see each other in the rest of the app, such as events and
        Members.
      </p>
    </DialogContent>
  );
}
