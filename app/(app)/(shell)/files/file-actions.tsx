"use client";

import { Ellipsis, ExternalLink, Pencil, Trash2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { SharedFileRow } from "@/server/shared-files/list";
import { removeFile, renameFile } from "./actions";

// What an officer does to a file on Manage shared files: the "…" menu on its
// row, tile and preview, and the two dialogs it opens. Drive, or the site the
// link goes to, is never touched.

/** The part of a file the menu and its dialogs need. */
export type ManagedFile = {
  id: string;
  name: string;
  /** What the file called itself: its name in Drive. */
  title: string;
  fromDrive: boolean;
  url: string;
  /** The daily check found it no longer opens. */
  unavailable: boolean;
};

export const managed = (file: SharedFileRow): ManagedFile => ({
  id: file.id,
  name: file.name,
  title: file.title,
  fromDrive: file.driveFileId !== null,
  url: file.url,
  unavailable: file.unavailable,
});

export type FileAction = { kind: "rename" | "remove"; file: ManagedFile };

/** The "…" button and its menu: 32px on desktop, 40px elsewhere. */
export function FileMenu({
  file,
  onChoose,
  className,
}: {
  file: ManagedFile;
  onChoose: (action: FileAction) => void;
  className?: string;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`More for ${file.name}`}
          className={cn(
            "relative flex size-10 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-control-hover data-[state=open]:bg-control-hover lg:size-8",
            // A 44px tap area around the 40px button.
            "before:absolute before:-inset-0.5 lg:before:hidden",
            className,
          )}
        >
          <Ellipsis aria-hidden className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {file.unavailable && (
          // For an owner who can still reach it.
          <>
            <DropdownMenuItem asChild>
              <a href={file.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden />
                {file.fromDrive ? "Open in Google Drive" : "Open link"}
              </a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={() => onChoose({ kind: "rename", file })}>
          <Pencil aria-hidden />
          Rename…
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-danger-fg [&_svg]:text-danger-fg"
          onSelect={() => onChoose({ kind: "remove", file })}
        >
          <Trash2 aria-hidden />
          Remove…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// Placeholder copy, not yet worded by the designer.
const FAILED = "Couldn't save that. Try again.";

/** Rename (a dialog, a sheet on phones) or the removal's confirmation. */
export function FileActionDialog({
  action,
  onDone,
  onClose,
}: {
  action: FileAction | null;
  onDone: () => void;
  onClose: () => void;
}) {
  // Keeps the last action while the dialog fades out.
  const [shown, setShown] = useState(action);
  if (action && action !== shown) setShown(action);
  return (
    <Dialog open={action !== null} onOpenChange={(open) => !open && onClose()}>
      {shown?.kind === "rename" && (
        <RenameDialog file={shown.file} onDone={onDone} />
      )}
      {shown?.kind === "remove" && (
        <RemoveDialog file={shown.file} onDone={onDone} />
      )}
    </Dialog>
  );
}

function RenameDialog({
  file,
  onDone,
}: {
  file: ManagedFile;
  onDone: () => void;
}) {
  const [name, setName] = useState(file.name);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await within15s(renameFile({ fileId: file.id, name }));
      if (result.ok) {
        toast.success("Renamed.");
        onDone();
      } else if (result.error === "invalid-input") {
        setError(result.fieldErrors.name?.[0] ?? FAILED);
      } else if (result.error === "not-found") {
        // Someone removed it since the page loaded.
        // Placeholder copy, not yet worded by the designer.
        toast.error("That file isn't in the list anymore.");
        onDone();
      } else {
        setError(FAILED);
      }
    } catch {
      setError(FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogContent
      title="Rename file"
      onOpenAutoFocus={(e) => {
        // The name is what an officer came to change.
        e.preventDefault();
        input.current?.focus();
        input.current?.select();
      }}
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={busy}>Cancel</Button>
          </DialogClose>
          <Button
            variant="primary"
            busy={busy}
            type="submit"
            form="rename-file"
          >
            {busy ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <form id="rename-file" onSubmit={save} noValidate>
        <Field
          id="rename-file-name"
          label="Name in HQ"
          error={error}
          below={
            file.fromDrive ? (
              <span className={cn("text-fg-muted", TYPE.small)}>
                Name in Drive: {file.title}
              </span>
            ) : undefined
          }
        >
          {(props) => (
            <input
              {...props}
              ref={input}
              value={name}
              maxLength={200}
              onChange={(e) => setName(e.target.value)}
              className={fieldClass(error)}
            />
          )}
        </Field>
      </form>
    </DialogContent>
  );
}

function RemoveDialog({
  file,
  onDone,
}: {
  file: ManagedFile;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    try {
      const result = await within15s(removeFile({ fileId: file.id }));
      if (result.ok || result.error === "not-found") {
        toast.success("Removed from the list.");
        onDone();
      } else {
        toast.error(FAILED);
      }
    } catch {
      toast.error(FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogContent
      title={`Remove ${file.name}?`}
      description={
        file.fromDrive
          ? "Members won't see it in HQ anymore. The file stays in Google Drive, and nobody is notified."
          : // Placeholder copy, not yet worded by the designer.
            "Members won't see it in HQ anymore. The page or file at the link isn't changed, and nobody is notified."
      }
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={busy}>Cancel</Button>
          </DialogClose>
          <Button variant="danger" busy={busy} onClick={remove}>
            {busy ? "Removing…" : "Remove file"}
          </Button>
        </>
      }
    />
  );
}
