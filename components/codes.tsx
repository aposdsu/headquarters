"use client";

import { Copy, Download } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonClass } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// Codes people type or compare: the authenticator key and backup codes, in
// mono 13/20 with tabular figures.

const MONO = "font-mono text-[0.8125rem] leading-5 tabular-nums";

function copy(text: string) {
  navigator.clipboard.writeText(text).then(
    () => toast.success("Copied."),
    // Placeholder copy, not yet worded by the designer.
    () => toast.error("Couldn't copy. Select the text instead."),
  );
}

/** A code to copy: a 40px bordered row with the code and a copy button. */
export function CodeToCopy({ code, label }: { code: string; label: string }) {
  return (
    <div className="flex h-10 items-center rounded-md border border-border-default bg-canvas pl-3">
      <code className={cn(MONO, "min-w-0 flex-1 truncate")}>{code}</code>
      <button
        type="button"
        aria-label={label}
        onClick={() => copy(code)}
        className={buttonClass(
          "invisible",
          "icon",
          "size-10 md:size-10 lg:size-10",
        )}
      >
        <Copy aria-hidden />
      </button>
    </div>
  );
}

/**
 * Backup codes in two columns, with Copy and Download under them: two
 * siblings, spaced by the panel they sit in.
 */
export function BackupCodes({ codes }: { codes: string[] }) {
  const text = codes.join("\n");
  return (
    <>
      <ul
        aria-label="Backup codes"
        className={cn(
          MONO,
          "grid grid-cols-2 gap-x-4 gap-y-1 rounded-md bg-canvas px-4 py-3",
        )}
      >
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex gap-2">
        <Button className="flex-1 md:flex-none" onClick={() => copy(text)}>
          <Copy aria-hidden />
          Copy
        </Button>
        <Button
          className="flex-1 md:flex-none"
          onClick={() => {
            const link = document.createElement("a");
            link.href = URL.createObjectURL(
              new Blob([`${text}\n`], { type: "text/plain" }),
            );
            link.download = "apo-hq-backup-codes.txt";
            link.click();
            // Later, so the browser has started the download first.
            setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          }}
        >
          <Download aria-hidden />
          Download
        </Button>
      </div>
    </>
  );
}
