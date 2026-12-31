"use client";

import {
  Image as Picture,
  Pencil,
  Pin,
  Smile,
  SquarePen,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogContent } from "@/components/ui/dialog";
import { RadioGroup } from "@/components/ui/radio-group";
import { withUndo } from "@/components/ui/undo";
import { THINGS, type Thing } from "@/lib/messages/shapes";
import type { ChapterChatSettings } from "@/server/messages/chapter-chats";
import { some } from "../words";
import { audienceOf } from "./audience";
import { Choices, WhoFooter } from "./choose-who";
import { failedSays, type WhoCan as Setting } from "./hq";
import { Loading } from "./loading";
import { useAnswer } from "./use-answer";
import type { OfChat } from "./who-can-do";

// Who can do each of the six things in a chapter chat, and changing one.

const ROWS: Record<Thing, { label: string; icon: LucideIcon }> = {
  write: { label: "Write messages", icon: Pencil },
  react: { label: "React and vote", icon: Smile },
  add: { label: "Add photos, files, events and polls", icon: Picture },
  pin: { label: "Pin a message", icon: Pin },
  remove: { label: "Remove other people's messages", icon: Trash2 },
  edit: { label: "Edit the name, photo and description", icon: SquarePen },
};

const NOTES = {
  everyone: () => "Everyone in the chat",
  admins: () => "Only group admins",
  some: (names: readonly string[]) => `Group admins and ${some(names)}`,
};

/** A row for each thing, with who can now. */
export const rowsOf = (chat: ChapterChatSettings) =>
  THINGS.map((thing) => ({
    thing,
    ...ROWS[thing],
    note: NOTES[chat.permissions[thing]](chat.some[thing]?.names ?? []),
  }));

const NOBODY: Setting["audience"] = {
  accountTypeIds: [],
  groupIds: [],
  positionIds: [],
};

const FAILED = "Couldn't save your change.";

/** Changes who can do one thing. */
export function WhoCan({
  hq,
  chat,
  thing,
  again,
  onBack,
}: OfChat & {
  thing: Thing;
  again: () => Promise<void>;
  onBack: () => void;
}) {
  const [was] = useState<Setting>(() => ({
    allows: chat.permissions[thing],
    audience: chat.some[thing]?.audience ?? NOBODY,
  }));
  const [wasChosen] = useState(() => Object.values(was.audience).flat());
  const [allows, setAllows] = useState(was.allows);
  const [chosen, setChosen] = useState<string[]>(wasChosen);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const {
    answer: choices,
    failed,
    again: askAgain,
    load,
  } = useAnswer(() => hq.choices(chat.id));
  // Closing the sheet while Save waits for the list leaves nothing to save.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const changed =
    allows !== was.allows ||
    (allows === "some" &&
      chosen.toSorted().join() !== wasChosen.toSorted().join());

  async function save() {
    if (saving) return;
    if (!changed) return onBack();
    let audience = NOBODY;
    if (allows === "some") {
      let list = choices;
      if (!list) {
        setSaving(true);
        // If it can't load, the sheet says so where the list would be.
        list = await load();
        if (!open.current) return;
        setSaving(false);
        if (!list) return;
      }
      if (chosen.length === 0) return setProblem("Choose at least one.");
      audience = audienceOf(list, chosen);
    }
    setSaving(true);
    const saved = await hq.setPermission(chat.id, thing, { allows, audience });
    if (saved.ok) await again();
    setSaving(false);
    if (!saved.ok) return setProblem(failedSays(saved, FAILED));
    toast.success(
      "Saved.",
      withUndo(async () => {
        const undone = await hq.setPermission(chat.id, thing, was);
        if (undone.ok) await again();
        else toast.error(failedSays(undone, FAILED));
      }),
    );
    onBack();
  }

  return (
    <DialogContent
      title={ROWS[thing].label}
      changed={changed}
      className="md:max-h-[min(82dvh,calc(100dvh-var(--toast-room,0px)-8px))]"
      footer={
        <WhoFooter problem={problem}>
          <Button disabled={saving} onClick={onBack}>
            Cancel
          </Button>
          <Button variant="primary" busy={saving} onClick={save}>
            Save
          </Button>
        </WhoFooter>
      }
    >
      <RadioGroup
        label="Who can do this"
        hideLabel
        value={allows}
        onChange={(next) => {
          // What's being saved stays what was pressed.
          if (saving) return;
          setAllows(next);
          setProblem(null);
        }}
        options={[
          { value: "everyone", label: "Everyone in the chat" },
          {
            value: "admins",
            label: "Only group admins",
            ...(thing === "write" && {
              hint: "For announcements: everyone reads, admins write.",
            }),
          },
          {
            value: "some",
            label: "Group admins and some people",
            hint: "Only counts for people in this chat.",
          },
        ]}
      />
      {allows === "some" && (
        <div className="mt-4">
          {choices ? (
            <Choices
              choices={choices}
              chosen={chosen}
              title={ROWS[thing].label}
              onChange={(next) => {
                setChosen(next);
                setProblem(null);
              }}
            />
          ) : (
            <Loading
              what="who can be in it"
              failed={failed}
              onRetry={askAgain}
            />
          )}
        </div>
      )}
    </DialogContent>
  );
}
