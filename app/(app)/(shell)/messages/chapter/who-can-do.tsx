"use client";

import { Eye, Shield, Trash2, Users } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { DialogClose, DialogContent } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { TYPE } from "@/components/ui/type";
import { withUndo } from "@/components/ui/undo";
import { cn } from "@/lib/utils";
import { now } from "@/server/clock";
import type { ChapterChatSettings } from "@/server/messages/chapter-chats";
import { useChange } from "../people/use-change";
import { people, shortDate, some } from "../words";
import { audienceOf, countSays, problemWithWho, whoIsIn } from "./audience";
import { ChooseWho, WhoFooter } from "./choose-who";
import type { ChapterChats } from "./hq";
import { Loading } from "./loading";
import { useAnswer } from "./use-answer";

const line =
  "-mx-4 box-content flex min-h-13 w-full items-center gap-3.5 px-4 py-1.5 text-left [&>svg]:size-5 [&>svg]:shrink-0";
const pressed = "focus-inside hover:bg-control-hover disabled:opacity-50";

const WHOLE_CHAPTER = "Everyone in the chapter";

function Words({ label, note }: { label: string; note?: ReactNode }) {
  return (
    <span className="min-w-0 flex-1">
      <span className="block">{label}</span>
      {note && (
        <span className={cn("block text-fg-muted", TYPE.small)}>{note}</span>
      )}
    </span>
  );
}

type Shown = {
  hq: ChapterChats;
  timeZone: string;
  me: string;
  onClose: () => void;
};

/**
 * "Who can do what" in one chapter chat: who it's for, whether new people see
 * what was said, and deleting it. From outside the chat it's all there is.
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
  const [step, setStep] = useState<"all" | "who" | "delete">("all");
  const title = named && chat ? chat.name : "Who can do what";
  if (!chat) {
    return (
      <DialogContent title={title} footer={null} changed={false}>
        <Loading failed={failed} onRetry={again} />
      </DialogContent>
    );
  }
  const at = { ...shown, chat };
  if (step === "delete") return <DeleteChat {...at} />;
  if (step === "who") {
    return <WhoIsInIt {...at} again={again} onBack={() => setStep("all")} />;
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
          label="Who's in this chat"
          note={
            <>
              {chat.everyone ? WHOLE_CHAPTER : some(chat.audienceNames)}
              {` · ${people(chat.size)}`}
              {chat.waiting > 0 && (
                <span className="block">
                  {`${people(chat.waiting)} ${chat.waiting === 1 ? "is" : "are"} waiting for room.`}
                </span>
              )}
            </>
          }
        />
      </button>
      <div className={line}>
        <Shield aria-hidden />
        <Words
          label="Group admins"
          note={
            chat.admins.length > 0
              ? `${some(chat.admins.map((a) => (a.id === shown.me ? "You" : a.name)))}. They can do all of this.`
              : // Placeholder copy, not yet worded by the designer.
                "Nobody."
          }
        />
      </div>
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

type OfChat = Shown & { chat: ChapterChatSettings };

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
    const wrong = problemWithWho(chosen, who.memberIds.size);
    if (wrong) return setProblem(wrong);
    setSaving(true);
    const saved = await hq.setPeople(chat.id, audienceOf(choices, chosen));
    if (saved.ok) await again();
    setSaving(false);
    if (!saved.ok)
      return setProblem(saved.words ?? "Couldn't save your change. Try again.");
    toast.success(
      "Saved.",
      withUndo(async () => {
        const undone = await hq.setPeople(chat.id, audience);
        if (undone.ok) await again();
        else
          toast.error(undone.words ?? "Couldn't save your change. Try again.");
      }),
    );
    onBack();
  }

  return (
    <DialogContent
      title="Who's in this chat"
      changed={changed}
      className="md:max-h-[82dvh]"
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
          onChange={(next) => {
            setChosen(next);
            setProblem(null);
          }}
        />
      ) : (
        <Loading failed={failed} onRetry={askAgain} />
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
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={saving}>Cancel</Button>
          </DialogClose>
          <Button
            variant="danger"
            busy={saving}
            onClick={async () => {
              // Placeholder copy, not yet worded by the designer: when it fails.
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
                      // Placeholder copy, not yet worded by the designer.
                      back.words ?? "Couldn't bring the chat back.",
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
