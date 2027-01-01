"use client";

import { Eye, Shield, Trash2, Users } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { TYPE } from "@/components/ui/type";
import { withUndo } from "@/components/ui/undo";
import type { Thing } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { now } from "@/server/clock";
import type { ChapterChatSettings } from "@/server/messages/chapter-chats";
import { useChange } from "../people/use-change";
import { people, shortDate, some } from "../words";
import { GroupAdmins } from "./admins";
import {
  ALL_CURRENT,
  audienceOf,
  countSays,
  problemWithWho,
  whoIsIn,
} from "./audience";
import { ChooseWho, WhoFooter } from "./choose-who";
import { failedSays, type ChapterChats } from "./hq";
import { Loading } from "./loading";
import { rowsOf, WhoCan } from "./one-setting";
import { line, pressed, Words } from "./row";
import { useAnswer } from "./use-answer";

type Shown = {
  hq: ChapterChats;
  timeZone: string;
  me: string;
  onClose: () => void;
};

/**
 * "Who can do what" in one chapter chat: who it's for, who each setting lets,
 * its group admins, whether new people see what was said, and deleting it. From outside the chat it's all there is.
 */
export function WhoCanDoWhat({
  chatId,
  named = false,
  ...shown
}: Shown & {
  chatId: string;
  /** Opened from somewhere other than the chat, so the title says which it is. */
  named?: boolean;
}) {
  const {
    answer: chat,
    failed,
    again,
  } = useAnswer(() => shown.hq.settings(chatId));
  const [step, setStep] = useState<"all" | "who" | "admins" | "delete" | Thing>(
    "all",
  );
  const title = named && chat ? chat.name : "Chat permissions";
  if (!chat) {
    return (
      <DialogContent title={title} footer={null} changed={false}>
        <Loading what="this chat's settings" failed={failed} onRetry={again} />
      </DialogContent>
    );
  }
  const at = { ...shown, chat };
  if (step === "delete") return <DeleteChat {...at} />;
  if (step === "who") {
    return <WhoIsInIt {...at} again={again} onBack={() => setStep("all")} />;
  }
  if (step === "admins") return <GroupAdmins {...at} again={again} />;
  if (step !== "all") {
    return (
      <WhoCan
        {...at}
        thing={step}
        again={again}
        onBack={() => setStep("all")}
      />
    );
  }
  return (
    <DialogContent
      title={title}
      description={
        chat.inChat
          ? undefined
          : "You aren't in this chat, so you can't read it. You can change who can do what."
      }
      footer={null}
      changed={false}
    >
      <button
        type="button"
        className={cn(line, pressed)}
        onClick={() => setStep("who")}
      >
        <Users aria-hidden />
        <Words
          label="Members"
          note={
            <>
              {chat.everyone ? ALL_CURRENT : some(chat.audienceNames)}
              {` · ${people(chat.size)}`}
              {chat.waiting > 0 && (
                <span className="block">{`${people(chat.waiting)} ${chat.waiting === 1 ? "is" : "are"} waiting for room. The app adds them as others leave.`}</span>
              )}
            </>
          }
        />
      </button>
      {rowsOf(chat).map(({ thing, label, icon: Icon, note }) => (
        <button
          key={thing}
          type="button"
          className={cn(line, pressed)}
          onClick={() => setStep(thing)}
        >
          <Icon aria-hidden />
          <Words label={label} note={note} />
        </button>
      ))}
      <button
        type="button"
        className={cn(line, pressed)}
        onClick={() => setStep("admins")}
      >
        <Shield aria-hidden />
        <Words
          label="Group admins"
          note={
            chat.admins.length > 0
              ? `${some(chat.admins.map((a) => (a.id === shown.me ? "You" : a.name)))}. They can do all of this.`
              : 'Not assigned. People with "Manage chapter chats" can assign someone.'
          }
        />
      </button>
      <SeeEarlier {...at} again={again} />
      <button
        type="button"
        className={cn(line, pressed, "text-danger-fg")}
        onClick={() => setStep("delete")}
      >
        <Trash2 aria-hidden />
        <Words label="Delete this chat for everyone" />
      </button>
    </DialogContent>
  );
}

export type OfChat = Shown & { chat: ChapterChatSettings };

function SeeEarlier({
  hq,
  timeZone,
  chat,
  again,
}: OfChat & { again: () => Promise<void> }) {
  const { save, saving } = useChange();
  const id = useId();
  const since = chat.earlierSince;
  return (
    <div className={line}>
      <Eye aria-hidden />
      <span className="min-w-0 flex-1">
        <span id={`${id}-label`} className="block">
          New people see earlier messages
        </span>
        <span
          id={`${id}-note`}
          className={cn("block text-fg-muted", TYPE.small)}
        >
          {since === null
            ? "They see a note that earlier messages are hidden."
            : `From ${shortDate(since, timeZone)} on. Older ones stay hidden.`}
        </span>
      </span>
      <Switch
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-note`}
        checked={since !== null}
        disabled={saving}
        onCheckedChange={async (on) => {
          if (await save(() => hq.setEarlier(chat.id, on))) await again();
        }}
      />
    </div>
  );
}

/** Changes who a chat is for, saying who leaves before it's saved. */
function WhoIsInIt({
  hq,
  chat,
  again,
  onBack,
}: OfChat & { again: () => Promise<void>; onBack: () => void }) {
  const {
    answer: choices,
    failed,
    again: askAgain,
  } = useAnswer(() => hq.choices(chat.id));
  const { audience } = chat;
  const [was] = useState(() => [
    ...audience.accountTypeIds,
    ...audience.groupIds,
    ...audience.positionIds,
  ]);
  const [chosen, setChosen] = useState(was);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const who = choices && whoIsIn(choices, chosen, chat.memberIds);
  const changed = [...chosen].sort().join() !== [...was].sort().join();

  async function save() {
    if (!choices || !who || saving) return;
    if (!changed) return onBack();
    const wrong = problemWithWho(chosen, who);
    if (wrong) return setProblem(wrong);
    setSaving(true);
    const saved = await hq.setPeople(chat.id, audienceOf(choices, chosen));
    if (saved.ok) await again();
    setSaving(false);
    if (!saved.ok)
      return setProblem(failedSays(saved, "Couldn't save your change."));
    toast.success(
      "Saved.",
      withUndo(async () => {
        const undone = await hq.setPeople(chat.id, audience);
        if (undone.ok) await again();
        else toast.error(failedSays(undone, "Couldn't save your change."));
      }),
    );
    onBack();
  }

  return (
    <DialogContent
      title="Members"
      changed={changed}
      className="md:max-h-[min(82dvh,calc(100dvh-var(--toast-room,0px)-8px))]"
      footer={
        who && (
          <WhoFooter says={countSays(chosen, who)} problem={problem}>
            <Button disabled={saving} onClick={onBack}>
              Cancel
            </Button>
            <Button variant="primary" busy={saving} onClick={save}>
              Save
            </Button>
          </WhoFooter>
        )
      }
    >
      {choices ? (
        <ChooseWho
          choices={choices}
          chosen={chosen}
          isMain={who!.isMain}
          onChange={(next) => {
            setChosen(next);
            setProblem(null);
          }}
        />
      ) : (
        <Loading what="who can be in it" failed={failed} onRetry={askAgain} />
      )}
    </DialogContent>
  );
}

/** How long a deleted chat can still be read, as HQ keeps it. */
const READABLE_MS = 30 * 24 * 60 * 60_000;

function DeleteChat({ hq, timeZone, chat, onClose }: OfChat) {
  const { save, saving } = useChange();
  return (
    <DialogContent
      title={`Delete ${chat.name} for everyone?`}
      description={`Nobody can write in it from now on. ${
        chat.size === 1 ? "Its 1 person" : `Its ${people(chat.size)}`
      } can read it for 30 more days, then it's deleted for good.`}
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
              const done = await save(
                () => hq.remove(chat.id),
                "Couldn't delete the chat. Try again.",
              );
              if (!done) return;
              onClose();
              const until = shortDate(now().getTime() + READABLE_MS, timeZone);
              toast.success(
                `Deleted for everyone. They can read it until ${until}.`,
                withUndo(async () => {
                  const back = await hq.bringBack(chat.id);
                  if (!back.ok)
                    toast.error(
                      back.words ?? "Couldn't bring the chat back. Try again.",
                    );
                }),
              );
            }}
          >
            Delete chat
          </Button>
        </>
      }
    />
  );
}
