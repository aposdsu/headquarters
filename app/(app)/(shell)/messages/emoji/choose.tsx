"use client";

import { useEffect, useState, type ComponentType } from "react";
import { DialogContent } from "@/components/ui/dialog";
import { TextButton } from "../states";
import { LoadingEmoji } from "./loading";
import type { PickerProps } from "./picker";

type Choosing = {
  /** The words they go in, which the dialog covers. */
  writing?: string;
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
      {writing !== undefined && (
        <p
          role="status"
          className="mb-2 min-h-5.5 shrink-0 truncate empty:hidden"
        >
          {writing}
        </p>
      )}
    </Picker>
  );
}
