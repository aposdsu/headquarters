"use client";

import { Smile } from "lucide-react";
import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { useMessages } from "../context";
import { EmojiDialog } from "../emoji/choose";
import type { Box, ScreenPart } from "../part";

const SHEET = "emoji";

/** On computers: phones have emoji on their own keyboard. */
function EmojiInBox({ box }: { box: Box }) {
  const { nav } = useMessages();
  const [cursor, setCursor] = useState(box.text.length);
  return (
    <>
      <button
        type="button"
        aria-label="Emoji"
        aria-haspopup="dialog"
        onClick={() => {
          setCursor(box.cursor());
          nav.openSheet(SHEET);
        }}
        className="hidden size-11 shrink-0 items-center justify-center rounded-full lg:flex"
      >
        <Smile aria-hidden className="size-5.5" />
      </button>
      <Dialog
        open={nav.sheet === SHEET}
        onOpenChange={(open) => !open && nav.closeSheet(SHEET)}
      >
        <EmojiDialog
          title="Emoji"
          writing={{ text: box.text, cursor }}
          onChoose={(emoji) => {
            box.insert(emoji);
            setCursor(box.cursor());
          }}
        />
      </Dialog>
    </>
  );
}

export default { InBox: EmojiInBox } satisfies ScreenPart;
