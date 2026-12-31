import { FileText } from "lucide-react";
import { toast } from "sonner";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// A file as a tile, in a chat and in a report of one.

export const fileTile = cn(
  "flex max-w-full items-center gap-2.5 rounded-2xl border border-border-default bg-canvas py-2 pr-3.5 pl-2 text-left",
  TYPE.body,
);

export function InFileTile({ name, detail }: { name: string; detail: string }) {
  return (
    <>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-control-hover">
        <FileText aria-hidden className="size-5" />
      </span>
      <span className="grid min-w-0">
        <span className="truncate font-medium">{name}</span>
        <span className={cn("text-fg-muted", TYPE.small)}>{detail}</span>
      </span>
    </>
  );
}

export const NOT_DOWNLOADED = "Couldn't download it. Try again.";

const KEY = "hq:told-of-downloads";
/** On a device's first download: nothing checks a file. */
export function sayUnchecked() {
  try {
    if (localStorage.getItem(KEY)) return;
    localStorage.setItem(KEY, "1");
  } catch {
    // Storage is turned off, so it says so each time.
  }
  toast.info(
    "Downloading. The app doesn't check files for viruses. Only open ones from people you trust.",
  );
}
