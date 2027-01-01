"use client";

import { Ban, MessageSquare, Shield, User, UserMinus } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent } from "@/components/ui/dialog";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { BlockQuestion } from "../blocking/question";
import { useBlocking } from "../blocking/use-blocked";
import { useMessages, useModel } from "../context";
import { useStartChat } from "../use-start-chat";
import { firstName, some } from "../words";
import { useChange } from "./use-change";

// What pressing someone in a chat's People opens: their chat, their profile,
// and for a group admin, making them one or removing them.

const line =
  "-mx-4 box-content flex min-h-13 w-full items-center gap-3.5 px-4 py-1.5 text-left focus-inside hover:bg-control-hover disabled:opacity-50 [&>svg]:size-5 [&>svg]:shrink-0";

function Words({ label, note }: { label: string; note?: ReactNode }) {
  return (
    <span className="min-w-0">
      <span className="block">{label}</span>
      {note && (
        <span className={cn("block text-fg-muted", TYPE.small)}>{note}</span>
      )}
    </span>
  );
}

/** Who's who in a group, and whether the member looking runs it. */
function useGroup(chatId: string) {
  const chat = useModel((state) => state.chats[chatId]);
  const people = useModel((state) => state.rooms[chatId]?.people) ?? [];
  const runs = chat?.kind === "group" && chat.you.inChat && chat.you.isAdmin;
  return { people, runs };
}

export function PersonSheet({
  chatId,
  memberId,
}: {
  chatId: string;
  memberId: string;
}) {
  const { nameOf, nav, service } = useMessages();
  const { people, runs } = useGroup(chatId);
  const { start, starting } = useStartChat();
  const { save, saving } = useChange();
  const [removing, setRemoving] = useState(false);
  const person = people.find((p) => p.memberId === memberId);
  const name = nameOf(memberId, chatId);
  const first = firstName(name);
  const blocking = useBlocking(memberId, name);
  const [asking, setAsking] = useState(false);

  if (asking) return <BlockQuestion chatId={chatId} memberId={memberId} />;
  if (removing) {
    return (
      <DialogContent
        title={`Remove ${name} from the group?`}
        description={`${first} stops getting this group's messages. The group sees that you removed ${first}.`}
        footerWeight="equal"
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={saving}>Cancel</Button>
            </DialogClose>
            <Button
              variant="danger"
              busy={saving}
              onClick={async () => {
                if (
                  !(await save(() => service?.removePerson(chatId, memberId)))
                )
                  return;
                nav.closeSheet();
                toast.success(`Removed ${name}.`);
              }}
            >
              Remove
            </Button>
          </>
        }
      />
    );
  }

  const isAdmin = person?.isAdmin ?? false;
  return (
    <DialogContent title={name} footer={null} changed={false}>
      <button
        type="button"
        className={line}
        disabled={starting !== null}
        onClick={async () => {
          const failed = await start([memberId]);
          if (failed) toast.error(failed);
        }}
      >
        <MessageSquare aria-hidden />
        <Words label={`Message ${first}`} />
      </button>
      {!person?.gone && (
        <Link href={`/members/${memberId}`} className={line}>
          <User aria-hidden />
          <Words label="View profile" />
        </Link>
      )}
      {person?.gone !== "account-deleted" &&
        (blocking.isBlocked ? (
          <button
            type="button"
            className={line}
            disabled={blocking.saving}
            onClick={async () => {
              if (await blocking.unblock()) nav.closeSheet();
            }}
          >
            <Ban aria-hidden />
            <Words label={`Unblock ${first}`} />
          </button>
        ) : (
          <button
            type="button"
            className={cn(line, "text-danger-fg")}
            onClick={() => setAsking(true)}
          >
            <Ban aria-hidden />
            <Words
              label={`Block ${first}`}
              note="Hides their messages here too."
            />
          </button>
        ))}
      {runs && person && (
        <div className="mt-2 border-t border-border-muted pt-2">
          <button
            type="button"
            className={line}
            disabled={saving}
            onClick={async () => {
              const done = await save(() =>
                service?.setAdmin(chatId, memberId, !isAdmin),
              );
              if (!done) return;
              nav.closeSheet();
              toast.success(
                isAdmin
                  ? `${first} isn't a group admin any more.`
                  : `${first} is a group admin now.`,
              );
            }}
          >
            <Shield aria-hidden />
            <Words
              label={isAdmin ? "Remove as group admin" : "Make a group admin"}
              note={!isAdmin && "Admins can remove people and edit the group."}
            />
          </button>
          <button
            type="button"
            className={cn(line, "text-danger-fg")}
            disabled={saving}
            onClick={() => setRemoving(true)}
          >
            <UserMinus aria-hidden />
            <Words label="Remove from the group" />
          </button>
        </div>
      )}
    </DialogContent>
  );
}

export function YouSheet({ chatId }: { chatId: string }) {
  const { me, nav, service } = useMessages();
  const { people, runs } = useGroup(chatId);
  const { save, saving } = useChange();
  const others = people.filter((p) => p.isAdmin && p.memberId !== me);
  return (
    <DialogContent title="You" footer={null} changed={false}>
      <Link href={`/members/${me}`} className={line}>
        <User aria-hidden />
        <Words label="View your profile" />
      </Link>
      {runs &&
        (others.length > 0 ? (
          <button
            type="button"
            className={line}
            disabled={saving}
            onClick={async () => {
              if (!(await save(() => service?.setAdmin(chatId, me, false))))
                return;
              nav.closeSheet();
              toast.success("You're not a group admin any more.");
            }}
          >
            <Shield aria-hidden />
            <Words
              label="Stop being a group admin"
              note={`${some(others.map((p) => p.name))} ${others.length > 1 ? "stay group admins" : "stays a group admin"}.`}
            />
          </button>
        ) : (
          <p className={cn("pt-2 text-fg-muted", TYPE.small)}>
            {
              "You're the only group admin. To stop, make someone else one first."
            }
          </p>
        ))}
    </DialogContent>
  );
}
