"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CHECK_THIS } from "@/lib/refusals";
import { cn, within15s } from "@/lib/utils";

/** What a CSV download action gives back: the file's name and its text. */
type CsvFile = { fileName: string; csv: string };
type Result =
  | { ok: true; data: CsvFile }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/**
 * "Download CSV": runs the action, which checks the permission on the
 * server, and saves what it returns. A text button on tablets and desktop,
 * a 40px icon button on phones, where a download is rare. When there's
 * something to change first, the server's own words say what.
 */
export function DownloadCsvButton({
  download,
  label,
  className,
}: {
  download: () => Promise<Result>;
  /** Words for a button that keeps them on phones too. */
  label?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);

  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(download(), { download: true });
      const refused = result.ok
        ? undefined
        : Object.values(result.fieldErrors ?? {})
            .flat()
            .find((words) => words !== CHECK_THIS);
      if (refused) {
        toast.error(refused);
        setBusy(false);
        return;
      }
      if (!result.ok) throw new Error(result.error);
      const url = URL.createObjectURL(
        new Blob([result.data.csv], { type: "text/csv;charset=utf-8" }),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = result.data.fileName;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${result.data.fileName}.`);
    } catch {
      toast.error("Couldn't download the file. Try again.");
    }
    setBusy(false);
  }

  return (
    <Button
      aria-label={label ?? "Download CSV"}
      busy={busy}
      onClick={save}
      className={cn(label ? undefined : "max-md:size-10 max-md:p-0", className)}
    >
      {!busy && <Download aria-hidden />}
      <span className={label ? undefined : "max-md:sr-only"}>
        {label ?? "Download CSV"}
      </span>
    </Button>
  );
}
