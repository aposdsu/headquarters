"use client";

import { Download } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { within15s } from "@/lib/utils";

/** What a CSV download action gives back: the file's name and its text. */
type CsvFile = { fileName: string; csv: string };
type Result = { ok: true; data: CsvFile } | { ok: false; error: string };

/**
 * Runs a CSV download action, which checks the permission on the server, and
 * saves the file it returns with the "Downloaded" toast.
 */
export function useCsvDownload(download: () => Promise<Result>) {
  const [busy, setBusy] = useState(false);

  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await within15s(download());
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
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't download the file. Try again.");
    }
    setBusy(false);
  }

  return { busy, save };
}

/**
 * "Download CSV": a text button on tablets and desktop, a 40px icon button
 * on phones, where a download is rare.
 */
export function DownloadCsvButton({
  download,
}: {
  download: () => Promise<Result>;
}) {
  const { busy, save } = useCsvDownload(download);
  return (
    <Button
      aria-label="Download CSV"
      busy={busy}
      onClick={save}
      className="max-md:size-10 max-md:p-0"
    >
      {!busy && <Download aria-hidden />}
      <span className="max-md:sr-only">Download CSV</span>
    </Button>
  );
}
