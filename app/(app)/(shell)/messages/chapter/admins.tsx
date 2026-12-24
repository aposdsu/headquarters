"use client";

import { UserPlus, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { DialogContent } from "@/components/ui/dialog";
import { SearchField } from "@/components/ui/search-field";
import { TYPE } from "@/components/ui/type";
import { withUndo } from "@/components/ui/undo";
import { LIMITS } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import type { AudienceChoices } from "@/server/messages/chapter-chats";
import { useChange } from "../people/use-change";
import { firstName } from "../words";
import { Loading } from "./loading";
import { line, pressed, Words } from "./row";
import { useAnswer } from "./use-answer";
import type { OfChat } from "./who-can-do";

const Photo = ({
  person,
}: {
  person: AudienceChoices["people"][number] | undefined;
}) => (
  <MemberAvatar
    size={40}
    initials={person?.initials ?? ""}
    photoUrl={person?.photoUrl}
  />
);

/** A chat's group admins, added and removed one at a time. */
export function GroupAdmins({
  hq,
  chat,
  me,
  again,
  onClose,
}: OfChat & { again: () => Promise<void> }) {
  const {
    answer: choices,
    failed,
    again: askAgain,
  } = useAnswer(() => hq.choices(chat.id));
  const { save, saving } = useChange();
  const [adding, setAdding] = useState(false);
  const [typed, setTyped] = useState("");
  const { admins } = chat;

  async function change(
    { id, name }: { id: string; name: string },
    to: boolean,
  ) {
    if (!(await save(() => hq.setAdmin(chat.id, id, to)))) return;
    setAdding(false);
    setTyped("");
    // Without "Manage chapter chats", being one is all that opens these
    // settings to them, and lets them undo it.
    const shutOut = id === me && !to && !hq.manages;
    if (shutOut) onClose();
    else await again();
    const [who, isnt] =
      id === me ? ["You're", "not"] : [firstName(name), "isn't"];
    const says = to
      ? // Placeholder words for yourself, until the design has some.
        `${id === me ? who : `${who} is`} a group admin now.`
      : `${who} ${isnt} a group admin any more.`;
    toast.success(
      says,
      shutOut
        ? undefined
        : withUndo(async () => {
            if (await save(() => hq.setAdmin(chat.id, id, !to))) await again();
          }),
    );
  }

  if (!choices)
    return (
      <DialogContent title="Group admins" footer={null} changed={false}>
        <Loading what="who can be in it" failed={failed} onRetry={askAgain} />
      </DialogContent>
    );

  if (adding) {
    const words = typed.trim().toLocaleLowerCase();
    const others = choices.people
      .filter(
        (p) =>
          chat.memberIds.includes(p.id) && !admins.some((a) => a.id === p.id),
      )
      .toSorted((a, b) => a.name.localeCompare(b.name));
    const found = others.filter((p) =>
      p.name.toLocaleLowerCase().includes(words),
    );
    return (
      <DialogContent
        title="Add a group admin"
        footer={null}
        changed={false}
        className="md:max-h-[82dvh]"
      >
        {others.length > LIMITS.smallGroup && (
          <SearchField
            label="Search people"
            className="mb-2"
            autoComplete="off"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        )}
        {found.length === 0 && words !== "" && (
          <p role="status" className="py-6 text-center text-fg-muted">
            {`No members match "${typed.trim()}".`}
          </p>
        )}
        <ul>
          {found.map((person) => (
            <li key={person.id}>
              <button
                type="button"
                className={cn(line, pressed)}
                disabled={saving}
                onClick={() => change(person, true)}
              >
                <Photo person={person} />
                <Words label={person.name} note={person.detail} />
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    );
  }

  return (
    <DialogContent title="Group admins" footer={null} changed={false}>
      <ul>
        {admins.map((admin) => {
          const person = choices.people.find((p) => p.id === admin.id);
          return (
            <li key={admin.id} className={line}>
              <Photo person={person} />
              <Words label={admin.name} note={person?.detail} />
              {admins.length > 1 && (
                <Button
                  variant="invisible"
                  size="icon"
                  aria-label={`Stop ${admin.id === me ? "" : `${admin.name} `}being a group admin`}
                  disabled={saving}
                  onClick={() => change(admin, false)}
                >
                  <X aria-hidden />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        className={cn(line, pressed)}
        onClick={() => setAdding(true)}
      >
        <UserPlus aria-hidden />
        <Words label="Add a group admin" />
      </button>
      <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
        {
          "People with \"Manage chapter chats\" can always change these settings. That doesn't let them read a chat they aren't in."
        }
      </p>
    </DialogContent>
  );
}
