"use client";

import { Folder } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { useShell } from "@/app/(app)/_shell/nav";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { pickFolder, type PickerSetup } from "@/lib/google-picker";
import { cn } from "@/lib/utils";
import type { UploadSetup } from "@/server/shared-files/uploads";
import { saveUploadFolder } from "../actions";
import { saveSettings } from "../save";
import { section } from "./uploads-form";

/** Where uploaded shared files go: the folder is picked signed in as HQ's files account. */
export function SharedFileUploads({
  setup,
  picker,
}: {
  setup: UploadSetup;
  picker: PickerSetup | null;
}) {
  const { appName } = useShell();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const connected = setup.state === "ready" || setup.state === "no-folder";

  async function choose(address: string) {
    if (!picker) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await pickFolder(picker, address);
      if (result.picked) {
        const saved = await saveSettings(
          saveUploadFolder({ folderId: result.picked.id }),
        );
        setError(saved.errors.folderId);
      } else if (result.why === "blocked") {
        toast.error(
          "Your browser blocked Google's sign-in window. Allow pop-ups for this site, then try again.",
        );
      }
    } catch {
      toast.error("Couldn't open Google Drive. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return section(
    "Shared file uploads",
    <div className="flex items-start gap-3">
      <Folder aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
      <div className="min-w-0 flex-1">
        <p className={TYPE.itemTitle}>{appName} shared files</p>
        <SetupLine setup={setup} />
        {connected && picker && (
          <Button
            size="small"
            className="mt-2"
            busy={busy}
            onClick={() => void choose(setup.address)}
          >
            Choose folder…
          </Button>
        )}
        {error && (
          <p role="alert" className={cn("mt-2 text-danger-fg", TYPE.small)}>
            {error}
          </p>
        )}
      </div>
    </div>,
  );
}

function SetupLine({ setup }: { setup: UploadSetup }) {
  switch (setup.state) {
    case "ready":
      return (
        <p className={cn("break-words text-fg-muted", TYPE.small)}>
          In the chapter&apos;s shared drive
        </p>
      );
    case "no-folder":
      return (
        <p className={cn("text-attention-fg", TYPE.small)}>
          Not set up yet. Uploads to shared files are off until you choose a
          folder.
        </p>
      );
    case "not-connected":
      return (
        <p className={cn("font-semibold text-danger-fg", TYPE.small)}>
          The app&apos;s files account isn&apos;t working, so uploads to shared
          files are off. The System page tells you how to fix it.
        </p>
      );
  }
}
