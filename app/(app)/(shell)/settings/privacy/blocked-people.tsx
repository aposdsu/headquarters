"use client";

import { useState } from "react";
import { toast } from "sonner";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { withUndo } from "@/components/ui/undo";
import { useOnline } from "@/components/use-online";
import { saved } from "@/lib/utils";
import { blockAgain, unblockPerson } from "./actions";

// Settings › You › Privacy: "People you blocked" in Messages.

type Blocked = {
  id: string;
  name: string;
  firstName: string;
  initials: string;
  photoUrl: string | null;
};

export function BlockedPeople({ start }: { start: Blocked[] }) {
  const [people, setPeople] = useState(start);
  // The page is kept after it's left, so the list it comes back with replaces
  // the one from before.
  const [from, setFrom] = useState(start);
  if (start !== from) {
    setFrom(start);
    setPeople(start);
  }
  const [saving, setSaving] = useState<string | null>(null);
  const online = useOnline();

  async function putBack(person: Blocked) {
    if (!(await saved(blockAgain({ memberId: person.id })))) {
      toast.error(`Couldn't block ${person.firstName}. Try again.`);
      return;
    }
    toast.success(`Blocked ${person.firstName}.`);
    setPeople((now) =>
      [...now.filter((p) => p.id !== person.id), person].sort((a, b) =>
        a.name.localeCompare(b.name),
      ),
    );
  }

  async function unblock(person: Blocked) {
    setSaving(person.id);
    if (await saved(unblockPerson({ memberId: person.id }))) {
      setPeople((now) => now.filter((p) => p.id !== person.id));
      toast.success(
        `Unblocked ${person.firstName}.`,
        withUndo(() => void putBack(person)),
      );
    } else {
      toast.error(`Couldn't unblock ${person.firstName}. Try again.`);
    }
    setSaving(null);
  }

  return (
    <section
      aria-labelledby="blocked-people"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <h3
        id="blocked-people"
        className="border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold"
      >
        People you blocked
      </h3>
      {people.length === 0 ? (
        <p className="px-4 py-3 text-fg-muted">
          {
            "You haven't blocked anyone. You can block someone from your chat with them."
          }
        </p>
      ) : (
        <ul>
          {people.map((person) => (
            <li
              key={person.id}
              className="flex min-h-14 items-center gap-3 border-t border-border-muted px-4 py-2 first:border-0"
            >
              <MemberAvatar
                size={32}
                initials={person.initials}
                photoUrl={person.photoUrl}
              />
              <span className="min-w-0 flex-1 wrap-anywhere">
                {person.name}
              </span>
              <Button
                aria-label={`Unblock ${person.name}`}
                busy={saving === person.id}
                disabled={saving !== null || !online}
                onClick={() => void unblock(person)}
              >
                Unblock
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
