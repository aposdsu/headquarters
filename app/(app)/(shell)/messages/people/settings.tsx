"use client";

import { LogOut, SquarePen } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { may } from "@/lib/messages/may";
import { LIMITS, type ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages, useModel } from "../context";
import { GroupPhoto, useGroupPhoto } from "../files/group-photo";
import { chatName, firstName } from "../words";
import { row } from "./list";
import { useChange } from "./use-change";

// A group's own lines under Settings: its name, description and photo, and leaving.

export function GroupSettings({ chat }: { chat: ChatView }) {
  const { showSheet } = useMessages();
  const { chatId } = chat;
  if (!chat.you.inChat) return null;
  return (
    <div className="pt-2 [&_svg]:size-5 [&_svg]:shrink-0">
      {may(chat.you, chat, "edit") && (
        <button
          type="button"
          className={row}
          onClick={() =>
            showSheet({ Whole: () => <EditGroup chatId={chatId} /> })
          }
        >
          <SquarePen aria-hidden />
          Edit name, photo and description
        </button>
      )}
      <button
        type="button"
        className={cn(row, "text-danger-fg")}
        onClick={() =>
          showSheet({ Whole: () => <LeaveGroup chatId={chatId} /> })
        }
      >
        <LogOut aria-hidden />
        Leave group
      </button>
    </div>
  );
}

/** A group's name, description and photo, or a chapter chat's, which always has a name. */
export function EditGroup({ chatId }: { chatId: string }) {
  const { model, nav, service } = useMessages();
  const chat = useModel((state) => state.chats[chatId]);
  const { save, saving } = useChange();
  const photo = useGroupPhoto(chatId);
  // What it was as this opened, so someone else's change doesn't count as this one's.
  const [was] = useState({
    name: chat?.name ?? "",
    description: chat?.description ?? "",
  });
  const [name, setName] = useState(was.name);
  const [description, setDescription] = useState(was.description);
  const [problem, setProblem] = useState<string>();
  if (!chat) return null;
  const isChapter = chat.kind === "chapter";
  const changed =
    name.trim() !== was.name ||
    description.trim() !== was.description ||
    photo.change !== undefined;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!changed) return nav.closeSheet();
    if (isChapter && !name.trim()) return setProblem("Enter a name.");
    const done = await save(async () => {
      const sent = await photo.send(model);
      if (!sent.ok) return sent;
      return isChapter
        ? service?.chapter?.saveDetails(chatId, {
            ...(name.trim() !== was.name && { name }),
            ...(description.trim() !== was.description && { description }),
            ...(sent.id !== undefined && { photoFileId: sent.id }),
          })
        : service?.saveDetails(chatId, {
            ...(name.trim() !== was.name && { name: name.trim() || null }),
            ...(description.trim() !== was.description && {
              description: description.trim() || null,
            }),
            ...(sent.id !== undefined && { photoFileId: sent.id }),
          });
    });
    if (!done) return;
    nav.closeSheet();
    toast.success("Saved.");
  }

  return (
    <DialogContent
      title="Edit group"
      changed={changed}
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={saving}>Cancel</Button>
          </DialogClose>
          <Button
            type="submit"
            form="edit-group"
            variant="primary"
            busy={saving}
          >
            Save
          </Button>
        </>
      }
    >
      <form
        id="edit-group"
        noValidate
        onSubmit={submit}
        className="flex flex-col gap-4"
      >
        <GroupPhoto chat={chat} photo={photo} />
        <Field id="edit-group-name" label="Name" error={problem}>
          {(props) => (
            <input
              {...props}
              maxLength={LIMITS.chatName}
              autoComplete="off"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setProblem(undefined);
              }}
              placeholder={
                isChapter
                  ? undefined
                  : chat.first
                      .map((person) => firstName(person.name))
                      .join(", ")
              }
              className={cn(fieldClass(problem), "text-ellipsis")}
            />
          )}
        </Field>
        <Field
          id="edit-group-description"
          label="Description"
          optional
          hint={`What the group is for. Up to ${LIMITS.chatDescription} characters.`}
        >
          {(props) => (
            <textarea
              {...props}
              rows={3}
              maxLength={LIMITS.chatDescription}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={fieldClass()}
            />
          )}
        </Field>
      </form>
    </DialogContent>
  );
}

function LeaveGroup({ chatId }: { chatId: string }) {
  const { me, nameOf, nav, service } = useMessages();
  const chat = useModel((state) => state.chats[chatId]);
  const people = useModel((state) => state.rooms[chatId]?.people) ?? [];
  const { save, saving } = useChange();
  const onlyAdmin =
    people.length > 1 && !people.some((p) => p.isAdmin && p.memberId !== me);
  // Undefined until HQ says who it would be.
  const [next, setNext] = useState<string | null>();
  useEffect(() => {
    if (!onlyAdmin) return;
    let stale = false;
    void service
      ?.nextAdmin(chatId)
      .catch(() => null)
      .then((memberId) => {
        if (!stale) setNext(memberId);
      });
    return () => {
      stale = true;
    };
  }, [onlyAdmin, service, chatId]);
  if (!chat) return null;
  return (
    <DialogContent
      title={`Leave ${chatName(chat)}?`}
      description="You stop getting this group's messages, and it goes from your list. The others see that you left. Anyone in the group can add you back."
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={saving}>Cancel</Button>
          </DialogClose>
          <Button
            variant="danger"
            busy={saving}
            disabled={onlyAdmin && next === undefined}
            onClick={async () => {
              const done = await save(
                () => service?.leaveGroup(chatId),
                "Couldn't leave the group. Try again.",
              );
              if (!done) return;
              nav.go({ chatId: null, about: false }, { replace: true });
              toast.success("You left the chat.");
            }}
          >
            Leave group
          </Button>
        </>
      }
    >
      {onlyAdmin && next !== undefined && (
        <p>
          {next
            ? `You're the only group admin, so ${nameOf(next, chatId)} becomes one. To choose someone else, make them a group admin first.`
            : // Placeholder copy, not yet worded by the designer: HQ didn't answer who.
              "You're the only group admin, so whoever has been in the group longest becomes one. To choose someone, make them a group admin first."}
        </p>
      )}
    </DialogContent>
  );
}
