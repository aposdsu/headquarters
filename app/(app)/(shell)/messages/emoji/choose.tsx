"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
} from "react";
import { DialogContent } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { TextButton } from "../states";
import { LoadingEmoji } from "./loading";
import type { PickerProps } from "./picker";

type Writing = { text: string; cursor: number };

type Choosing = {
  /** The words they go in, which the dialog covers. */
  writing?: Writing;
  onChoose: (emoji: string) => void;
};

/** Every emoji, in a dialog. The picker and its list load when this first opens. */
export function EmojiDialog({
  title,
  ...choosing
}: Choosing & { title: string }) {
  return (
    <DialogContent
      title={title}
      footer={null}
      changed={false}
      bodyClassName="flex flex-col"
    >
      <Choose {...choosing} />
    </DialogContent>
  );
}

/** Apart from its dialog, whose own code runs while it's still closed. */
function Choose({ writing, onChoose }: Choosing) {
  const [Picker, setPicker] = useState<ComponentType<PickerProps> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (failed || Picker) return;
    let closed = false;
    import("./picker").then(
      (it) => !closed && setPicker(() => it.Picker),
      () => !closed && setFailed(true),
    );
    return () => {
      closed = true;
    };
  }, [failed, Picker]);
  if (failed)
    return (
      <p role="alert" className="py-4 text-center text-fg-muted">
        <span>{"Couldn't load the emoji."}</span>{" "}
        <TextButton onClick={() => setFailed(false)}>Try again</TextButton>
      </p>
    );
  if (!Picker) return <LoadingEmoji />;
  return (
    <Picker onChoose={onChoose} onFailed={() => setFailed(true)}>
      {writing && <Words {...writing} />}
    </Picker>
  );
}

/** What's being written: three lines of it, with the cursor's in the middle. */
function Words({ text, cursor }: Writing) {
  const words = useRef<HTMLParagraphElement>(null);
  const at = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const [el, mark] = [words.current!, at.current!];
    el.scrollTop = mark.offsetTop + mark.offsetHeight / 2 - el.clientHeight / 2;
  }, [text, cursor]);
  return (
    <p
      ref={words}
      role="status"
      className={cn(
        "relative mb-2 max-h-[3lh] shrink-0 overflow-hidden wrap-break-word whitespace-pre-wrap",
        !text && "hidden",
      )}
    >
      {text.slice(0, cursor)}
      <span ref={at} />
      {text.slice(cursor)}
    </p>
  );
}
