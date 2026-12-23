"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { RadioGroup } from "@/components/ui/radio-group";
import { ordinal } from "@/lib/leaderboard";
import { within15s } from "@/lib/utils";
import { joinWaitingList } from "./actions";

/** Joining a full event's waiting list: the member's place, and how a spot comes. */
export function JoinDialog({
  id,
  place,
  askFirstHint,
  onClose,
}: {
  id: string;
  place: number;
  askFirstHint: string | null;
  onClose: () => void;
}) {
  const [askFirst, setAskFirst] = useState(false);
  const [busy, setBusy] = useState(false);
  const router = useRouter();

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    let result: Awaited<ReturnType<typeof joinWaitingList>> | null = null;
    try {
      result = await within15s(joinWaitingList({ eventId: id, askFirst }));
    } catch {
      // A dropped or slow request: joining again is safe.
    }
    setBusy(false);
    if (result?.ok) {
      toast.success(`You're ${ordinal(result.data.place)} in line.`);
      onClose();
      return;
    }
    const refused = result?.error === "invalid-input" ? result : null;
    toast.error(
      refused?.fieldErrors[""]?.[0] ??
        // Placeholder copy, not yet worded by the designer.
        "Couldn't put you on the waiting list. Check your connection and try again.",
    );
    if (refused) {
      // Something changed since the page loaded, such as a spot opening: back
      // to the event, showing what they can do now.
      onClose();
      router.refresh();
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title="Join waiting list"
        footer={
          <>
            <DialogClose asChild>
              <Button>Cancel</Button>
            </DialogClose>
            <Button variant="primary" busy={busy} onClick={submit}>
              Join waiting list
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p>{`You'd be ${ordinal(place)} in line.`}</p>
          {askFirstHint ? (
            <RadioGroup
              label="When a spot opens"
              value={askFirst ? "ask" : "move"}
              onChange={(v) => setAskFirst(v === "ask")}
              options={[
                {
                  value: "move",
                  label: "Move me in at once",
                  hint: "You get the spot and a notification.",
                },
                { value: "ask", label: "Ask me first", hint: askFirstHint },
              ]}
            />
          ) : (
            <p>
              When a spot opens, you get it at once and HQ tells you. If you
              can&apos;t go anymore, leave the waiting list.
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
