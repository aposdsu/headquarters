"use client";

import { ImageOff } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { leaveFor } from "@/lib/leave";
import { cn, within15s } from "@/lib/utils";
import {
  fileTile,
  InFileTile,
  NOT_DOWNLOADED,
  sayUnchecked,
} from "../../messages/files/tile";
import { NO_LONGER } from "../../messages/files/words";
import type { ShownFile } from "../show";
import { files as addressesOf } from "./actions";

// A report's own copies of photos and files. Nothing of a photo is loaded
// until someone chooses to see it: a reported one may be upsetting.

type Found = Extract<
  Awaited<ReturnType<typeof addressesOf>>,
  { ok: true }
>["data"];

/** Null when HQ didn't answer. */
async function find(
  reportId: string,
  fileIds: string[],
): Promise<Found | null> {
  const answer = await within15s(addressesOf({ reportId, fileIds })).catch(
    () => null,
  );
  return answer?.ok ? answer.data : null;
}

export function ReportedPhotos({
  reportId,
  ids,
}: {
  reportId: string;
  ids: string[];
}) {
  const [found, setFound] = useState<Found | null>(null);
  const [state, setState] = useState<"hidden" | "asking" | "failed">("hidden");
  async function show() {
    setState("asking");
    const now = await find(reportId, ids);
    setFound(now);
    setState(now ? "hidden" : "failed");
  }
  if (found) {
    return (
      <div className="flex flex-wrap gap-2 pt-1">
        {found.map(({ id, address }) =>
          address ? (
            // eslint-disable-next-line @next/next/no-img-element -- a signed address of the messages service's
            <img
              key={id}
              src={address.show}
              alt="A photo from the report"
              onError={() => {
                setFound(null);
                setState("failed");
              }}
              className="max-h-80 max-w-full rounded-md bg-avatar-bg object-contain"
            />
          ) : (
            <Missing key={id} />
          ),
        )}
      </div>
    );
  }
  const one = ids.length === 1;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-1">
      <p role={state === "failed" ? "alert" : undefined}>
        {state === "failed"
          ? // Placeholder copy, not yet worded by the designer: the chat's own line, with this button.
            `Couldn't load ${one ? "this photo" : "these photos"}.`
          : one
            ? "1 photo, hidden until you choose to see it."
            : // Placeholder copy, not yet worded by the designer: only one photo's is.
              `${ids.length} photos, hidden until you choose to see them.`}
      </p>
      <Button busy={state === "asking"} onClick={() => void show()}>
        {one ? "Show photo" : "Show photos"}
      </Button>
    </div>
  );
}

function Missing() {
  return (
    <p className={cn("flex items-center gap-2 text-fg-muted", TYPE.body)}>
      <ImageOff aria-hidden className="size-4 shrink-0" />
      {NO_LONGER}
    </p>
  );
}

export function ReportedFile({
  reportId,
  file: { id, name, detail },
}: {
  reportId: string;
  file: ShownFile;
}) {
  const [saving, setSaving] = useState(false);
  async function save() {
    if (saving) return;
    setSaving(true);
    const address = (await find(reportId, [id]))?.[0]?.address;
    setSaving(false);
    if (!address) return void toast.error(NOT_DOWNLOADED);
    // The page stays, so a note typed on it is kept.
    leaveFor(() => window.location.assign(address.download));
    sayUnchecked();
  }
  return (
    <button
      type="button"
      aria-busy={saving}
      onClick={() => void save()}
      className={cn(fileTile, "mt-1 hover:bg-control-hover")}
    >
      <InFileTile name={name} detail={detail} />
    </button>
  );
}
