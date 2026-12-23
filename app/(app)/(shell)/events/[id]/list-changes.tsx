"use client";

import { CircleAlert, Ellipsis, UserPlus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { MemberPicker, type PickableMember } from "@/components/member-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { spotsOf } from "@/lib/counted-words";
import { within15s } from "@/lib/utils";
import { addPeople, takeOffList } from "../actions";

// Changing an event's sign-up list, for anyone who can edit the event, at
// any time until it's closed: adding people (past the limit if need be) and
// taking someone off, whose spot goes to the next person waiting.

type Result = Awaited<ReturnType<typeof addPeople>>;

function refused(result: Result | null, fallback: string) {
  toast.error(
    (result?.ok === false &&
      "fieldErrors" in result &&
      result.fieldErrors[""]?.[0]) ||
      fallback,
  );
}

/** "Add people" and its dialog. */
export function AddPeople({
  eventId,
  members,
  limit,
  taken,
  row = false,
}: {
  eventId: string;
  /** Everyone who can be added: the roster, less those signed up. */
  members: PickableMember[];
  limit: number | null;
  /** Spots taken now. */
  taken: number;
  /** The phone's full-width button, as the list box's last row. */
  row?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const count = chosen.length;
  const after = taken + count;
  const over = limit !== null && count > 0 && after > limit;

  const close = () => {
    setOpen(false);
    setChosen([]);
  };

  const submit = async () => {
    if (busy || !count) return;
    setBusy(true);
    let result: Result | null = null;
    try {
      result = await within15s(addPeople({ eventId, memberIds: chosen }));
    } catch {
      // A dropped or slow request: adding again is safe.
    }
    setBusy(false);
    if (result?.ok) {
      toast.success(
        count === 1
          ? // Placeholder copy for one person, not yet worded by the designer.
            "Added 1 person. They were told."
          : `Added ${count} people. They were told.`,
      );
      close();
    } else {
      // Placeholder copy, not yet worded by the designer.
      refused(
        result,
        "Couldn't add them. Check your connection and try again.",
      );
    }
  };

  return (
    <>
      <Button
        size={row ? "control" : "small"}
        onClick={() => setOpen(true)}
        className={row ? "w-full" : undefined}
      >
        <UserPlus aria-hidden />
        Add people
      </Button>
      {open && (
        <Dialog open onOpenChange={(o) => !o && close()}>
          <DialogContent
            title="Add people"
            footer={
              <>
                <DialogClose asChild>
                  <Button>Cancel</Button>
                </DialogClose>
                <Button
                  variant="primary"
                  busy={busy}
                  disabled={!count}
                  onClick={submit}
                >
                  {busy
                    ? "Adding…"
                    : count === 1
                      ? "Add 1 person"
                      : `Add ${count} people`}
                </Button>
              </>
            }
          >
            <MemberPicker
              members={members}
              chosen={chosen}
              onChange={setChosen}
              label="Search members"
              title="Add people"
              placeholder="Search members"
              inDialog
            />
            {over && (
              <p className="mt-2 flex items-start gap-2 text-attention-fg">
                <CircleAlert aria-hidden className="mt-[3px] size-4 shrink-0" />
                <span>
                  This puts the event over its limit: {spotsOf(after, limit)}.
                  Nobody on the waiting list is moved.
                </span>
              </p>
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

/** A sign-up row's "…" menu, with taking them off the list. */
export function RowMenu({
  eventId,
  memberId,
  name,
}: {
  eventId: string;
  memberId: string;
  name: string;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const takeOff = async () => {
    if (busy) return;
    setBusy(true);
    let result: Awaited<ReturnType<typeof takeOffList>> | null = null;
    try {
      result = await within15s(takeOffList({ eventId, memberId }));
    } catch {
      // A dropped or slow request: taking them off again is safe.
    }
    setBusy(false);
    if (result?.ok) {
      setConfirming(false);
      toast.success(`${name} is off the list.`);
    } else {
      // Placeholder copy, not yet worded by the designer.
      refused(
        result,
        "Couldn't take them off the list. Check your connection and try again.",
      );
    }
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="invisible"
            size="icon"
            aria-label={`More for ${name}`}
            className="-mr-2 self-center"
          >
            <Ellipsis aria-hidden className="text-fg-muted" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuItem
            onSelect={() => setConfirming(true)}
            className="text-danger-fg [&_svg]:text-danger-fg"
          >
            Take off the list…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent
          title={`Take ${name} off the list?`}
          description="They're told. Their spot goes to the next person on the waiting list."
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button variant="danger" busy={busy} onClick={takeOff}>
                Take off list
              </Button>
            </>
          }
        />
      </Dialog>
    </>
  );
}
