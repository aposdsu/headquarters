"use client";

import { Folder } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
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
      // Placeholder copy, not yet worded by the designer.
      toast.error("Google's file picker didn't open. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return section(
    "Shared file uploads",
    <div className="flex items-start gap-3">
      <Folder aria-hidden className="mt-0.5 size-4 shrink-0 text-fg-muted" />
      <div className="min-w-0 flex-1">
        <p className={TYPE.itemTitle}>HQ shared files</p>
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
          In the HQ shared drive · as {setup.address}
        </p>
      );
    case "no-folder":
      return (
        <p className={cn("text-attention-fg", TYPE.small)}>
          Not set up yet. Uploads to shared files are off until you choose a
          folder.
        </p>
      );
    // Placeholder copy, not yet worded by the designer.
    case "not-working":
      return (
        <p className={cn("font-semibold text-danger-fg", TYPE.small)}>
          HQ can&apos;t use any of its Google accounts right now, so uploads to
          shared files are off. The System page tells you how to fix it.
        </p>
      );
    case "not-connected":
      return (
        <p className={cn("text-attention-fg", TYPE.small)}>
          HQ&apos;s files account isn&apos;t connected, so uploads to shared
          files are off. An admin connects it in Settings › Google connection.
        </p>
      );
    case "wrong-account":
      return (
        <p
          className={cn("font-semibold break-words text-danger-fg", TYPE.small)}
        >
          HQ&apos;s files account is connected as {setup.connectedAs}, not{" "}
          {setup.address}, so uploads to shared files are off. An admin
          reconnects it as {setup.address} in Settings › Google connection.
        </p>
      );
  }
}
