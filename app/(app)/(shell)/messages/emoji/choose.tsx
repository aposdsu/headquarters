"use client";

import { useEffect, useState, type ComponentType } from "react";
import { DialogContent } from "@/components/ui/dialog";
import { TextButton } from "../states";
import { LoadingEmoji } from "./loading";
import type { PickerProps } from "./picker";

/** Every emoji, in a dialog. The picker and its list load when this first opens. */
export function EmojiDialog({
  title,
  writing,
  onChoose,
}: {
  title: string;
  /** The words they go in, which the dialog covers. */
  writing?: string;
  onChoose: (emoji: string) => void;
}) {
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
  return (
    <DialogContent
      title={title}
      footer={null}
      changed={false}
      bodyClassName="flex flex-col"
    >
      {failed ? (
        <p role="alert" className="py-4 text-center text-fg-muted">
          {"Couldn't load the emoji. "}
          <TextButton onClick={() => setFailed(false)}>Try again</TextButton>
        </p>
      ) : Picker ? (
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
      ) : (
        <LoadingEmoji />
      )}
    </DialogContent>
  );
}
