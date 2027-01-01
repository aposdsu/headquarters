"use client";

import { useState } from "react";
import { SegmentedControl } from "@/components/ui/segmented-control";

// The email in a frame with no scripts, at the width a desktop mail app gives
// it or a phone's.
const WIDTHS = { desktop: 640, phone: 375 } as const;
type Size = keyof typeof WIDTHS;

export function PreviewFrame({ html, title }: { html: string; title: string }) {
  const [size, setSize] = useState<Size>("desktop");
  return (
    <div>
      <SegmentedControl
        label="Preview width"
        value={size}
        options={[
          { value: "desktop", label: "Desktop" },
          { value: "phone", label: "Phone" },
        ]}
        onChange={setSize}
      />
      <div
        role="region"
        aria-label={title}
        tabIndex={0}
        className="mt-4 overflow-x-auto rounded-md border border-border-default"
      >
        <iframe
          title={title}
          srcDoc={html}
          sandbox=""
          style={{ width: WIDTHS[size] }}
          className="block h-[720px] max-w-none bg-canvas"
        />
      </div>
    </div>
  );
}
