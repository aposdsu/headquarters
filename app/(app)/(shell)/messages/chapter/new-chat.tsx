"use client";

import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { RadioGroup } from "@/components/ui/radio-group";
import { TYPE } from "@/components/ui/type";
import { LIMITS } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { NOBODY_CAN } from "@/lib/messages/chapter-chats";
import type { AudienceChoices } from "@/server/messages/chapter-chats";
import { firstName } from "../words";
import { audienceOf, countSays, problemWithWho, whoIsIn } from "./audience";
import { ChooseWho, WhoFooter } from "./choose-who";
import { failedSays, type ChapterChats } from "./hq";
import { Loading } from "./loading";
import { useAnswer } from "./use-answer";

const FORM = "new-chapter-chat";

/** "New chapter chat". */
export function NewChapterChat({
  hq,
  startsWith,
  onMade,
}: {
  hq: ChapterChats;
  /** What it starts out being for, such as the group whose page this is. */
  startsWith?: { id: string; name: string };
  /** Made, and closed: its id, when whoever made it is in it. */
  onMade: (chatId: string | null) => void;
}) {
  const { answer: choices, failed, again } = useAnswer(() => hq.choices());
  const [id] = useState(() => crypto.randomUUID());
  const [name, setName] = useState(startsWith?.name ?? "");
  const [chosen, setChosen] = useState<string[]>(
    startsWith ? [startsWith.id] : [],
  );
  const [admin, setAdmin] = useState("");
  const [nameProblem, setNameProblem] = useState<string>();
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const who = choices && whoIsIn(choices, chosen);
  // Making a chat you aren't part of doesn't put you in it.
  const outside =
    who !== null && chosen.length > 0 && !who.memberIds.has(choices!.me);
  // Someone chosen who isn't in it any more doesn't run it.
  const adminId = outside && who.memberIds.has(admin) ? admin : "";

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!choices || !who || saving) return;
    setProblem(null);
    setNameProblem(undefined);
    if (!name.trim()) return setNameProblem("Enter a name.");
    const wrong =
      problemWithWho(chosen, who) ??
      (who.memberIds.size === 0 ? NOBODY_CAN : null) ??
      (outside && !adminId ? "Choose a group admin." : null);
    if (wrong) return setProblem(wrong);
    setSaving(true);
    const made = await hq.create({
      id,
      name: name.trim(),
      ...audienceOf(choices, chosen),
      adminMemberId: adminId || undefined,
    });
    setSaving(false);
    if (!made.ok)
      return setProblem(failedSays(made, "Couldn't create the chat."));
    const runs = choices.people.find((p) => p.id === adminId);
    toast.success(
      runs
        ? `Chat created. ${firstName(runs.name)} runs it, and you aren't in it.`
        : "Chat created. Its people see it now.",
    );
    onMade(outside ? null : id);
  }

  return (
    <DialogContent
      title="New chapter chat"
      changed={
        name.trim() !== (startsWith?.name ?? "") ||
        chosen.join() !== (startsWith?.id ?? "")
      }
      className="md:max-h-[min(82dvh,calc(100dvh-var(--toast-room,0px)-8px))]"
      footer={
        who && (
          <WhoFooter says={countSays(chosen, who)} problem={problem}>
            <DialogClose asChild>
              <Button disabled={saving}>Cancel</Button>
            </DialogClose>
            <Button type="submit" form={FORM} variant="primary" busy={saving}>
              Create chat
            </Button>
          </WhoFooter>
        )
      }
    >
      {!choices ? (
        <Loading what="who can be in it" failed={failed} onRetry={again} />
      ) : (
        <form
          id={FORM}
          noValidate
          onSubmit={submit}
          className="flex flex-col gap-4"
        >
          <Field id="chapter-chat-name" label="Name" error={nameProblem}>
            {(props) => (
              <input
                {...props}
                maxLength={LIMITS.chatName}
                autoComplete="off"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setNameProblem(undefined);
                }}
                className={fieldClass(nameProblem)}
              />
            )}
          </Field>
          <section aria-labelledby="chapter-chat-who">
            <h3 id="chapter-chat-who" className="mb-1 font-semibold">
              Members
            </h3>
            <ChooseWho
              choices={choices}
              chosen={chosen}
              isMain={who!.isMain}
              onChange={(next) => {
                setChosen(next);
                setProblem(null);
              }}
            />
          </section>
          {outside && who.memberIds.size > 0 && (
            <section>
              <h3 className="font-semibold">Group admin</h3>
              <p className={cn("mt-1 mb-3 text-fg-muted", TYPE.small)}>
                {
                  "You won't be in this chat, so choose someone in it to run it."
                }
              </p>
              <GroupAdmin
                people={choices.people.filter((p) => who.memberIds.has(p.id))}
                value={adminId}
                onChange={(memberId) => {
                  setAdmin(memberId);
                  setProblem(null);
                }}
              />
            </section>
          )}
        </form>
      )}
    </DialogContent>
  );
}

function GroupAdmin({
  people,
  value,
  onChange,
}: {
  people: AudienceChoices["people"];
  value: string;
  onChange: (memberId: string) => void;
}) {
  return (
    <RadioGroup
      label="Group admin"
      hideLabel
      value={value}
      onChange={onChange}
      options={people
        .toSorted((a, b) => a.name.localeCompare(b.name))
        .map((person) => ({
          value: person.id,
          label: (
            <span className="flex items-center gap-3">
              <MemberAvatar
                size={40}
                initials={person.initials}
                photoUrl={person.photoUrl}
              />
              <span className="min-w-0">
                <span className="block">{person.name}</span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {person.detail}
                </span>
              </span>
            </span>
          ),
        }))}
    />
  );
}
