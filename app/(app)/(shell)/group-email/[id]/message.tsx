"use client";

import { useRef } from "react";
import { ChipTooltip } from "@/components/rich-text-merge-tag";
import { RICH_TEXT } from "@/components/rich-text-style";
import { FIRST_NAME_CHIP } from "@/lib/group-email";
import { withChips } from "@/lib/merge-tags";
import { cn } from "@/lib/utils";

/** The message as written, each first name shown as the chip the editor shows. */
export function Message({ html }: { html: string }) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <>
      <div
        ref={box}
        className={cn(
          "rounded-md border border-border-default bg-canvas p-4",
          RICH_TEXT,
        )}
        dangerouslySetInnerHTML={{
          __html: withChips(html, FIRST_NAME_CHIP, { editable: false }),
        }}
      />
      <ChipTooltip area={box} explains={FIRST_NAME_CHIP.explains} />
    </>
  );
}
