"use client";

import { useShell } from "@/app/(app)/_shell/nav";
import {
  Ellipsis,
  ExternalLink,
  FolderInput,
  Pencil,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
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
import { cn, couldnt, within15s } from "@/lib/utils";
import type { SharedFolderRow } from "@/server/shared-files/folders";
import type { FileKind } from "@/server/shared-files/kinds";
import type { SharedFileRow } from "@/server/shared-files/list";
import { removeFile, removeFolder, renameFile, renameFolder } from "./actions";

// What an officer does to a file or folder on Manage shared files: the "…"
// menu on its row, tile and preview, and the dialogs for renaming and removing
// it (moving it is move-dialog.tsx, a new version new-version.tsx). None of
// these touch Drive, or the site the link goes to.

/** The part of a file the menu and its dialogs need. */
export type ManagedFile = {
  type: "file";
  id: string;
  name: string;
  kind: FileKind;
  /** The folder it's in; null at the top level. */
  parentId: string | null;
  starredForEveryone: boolean;
  /** What the file called itself: its name in Drive. */
  title: string;
  fromDrive: boolean;
  /** Uploaded from HQ, so it can be given a new version. */
  uploaded: boolean;
  url: string;
  /** The daily check found it no longer opens. */
  unavailable: boolean;
};

/** The part of a folder the menu and its dialogs need. */
export type ManagedFolder = {
  type: "folder";
  id: string;
  name: string;
  parentId: string | null;
  starredForEveryone: boolean;
  /** Everything removing it takes. */
  files: number;
  folders: number;
};

export type ManagedItem = ManagedFile | ManagedFolder;

export const managedFolder = (folder: SharedFolderRow): ManagedFolder => ({
  type: "folder",
  id: folder.id,
  name: folder.name,
  parentId: folder.parentId,
  starredForEveryone: folder.starredForEveryone !== null,
  files: folder.allFiles,
  folders: folder.allFolders,
});

export const managed = (file: SharedFileRow): ManagedFile => ({
  type: "file",
  id: file.id,
  name: file.name,
  kind: file.kind,
  parentId: file.folderId,
  starredForEveryone: file.starredForEveryone !== null,
  title: file.title,
  fromDrive: file.driveFileId !== null,
  uploaded: file.uploaded,
  url: file.url,
  unavailable: file.unavailable,
});

export type FileAction =
  | {
      kind: "move" | "rename" | "remove" | "star-for-everyone";
      item: ManagedItem;
    }
  | { kind: "new-version"; item: ManagedFile };

/** The "…" button and its menu. */
export function FileMenu({
  item,
  onChoose,
  className,
}: {
  item: ManagedItem;
  onChoose: (action: FileAction) => void;
  className?: string;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`More for ${item.name}`}
          className={cn(
            "relative flex size-9 shrink-0 items-center justify-center rounded-md text-fg-muted hover:bg-control-hover data-[state=open]:bg-control-hover md:size-10 lg:size-8",
            // The tap area is 44px whatever its size.
            "before:absolute before:-inset-1 md:before:-inset-0.5 lg:before:hidden",
            className,
          )}
        >
          <Ellipsis aria-hidden className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {item.type === "file" && item.uploaded && (
          <DropdownMenuItem
            onSelect={() => onChoose({ kind: "new-version", item })}
          >
            <Upload aria-hidden />
            Upload a new version…
          </DropdownMenuItem>
        )}
        {item.type === "file" && item.unavailable && (
          // For an owner who can still reach it.
          <>
            <DropdownMenuItem asChild>
              <a href={item.url} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden />
                {item.fromDrive ? "Open in Google Drive" : "Open link"}
              </a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={() => onChoose({ kind: "move", item })}>
          <FolderInput aria-hidden />
          Move to…
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => onChoose({ kind: "rename", item })}>
          <Pencil aria-hidden />
          Rename…
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => onChoose({ kind: "star-for-everyone", item })}
        >
          <Star aria-hidden />
          {item.starredForEveryone
            ? "Unstar for everyone"
            : "Star for everyone"}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          className="text-danger-fg [&_svg]:text-danger-fg"
          onSelect={() => onChoose({ kind: "remove", item })}
        >
          <Trash2 aria-hidden />
          {item.type === "folder" ? "Remove folder…" : "Remove…"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export const FAILED = "Couldn't save that. Try again.";
export const GONE = {
  file: "That file isn't in the list anymore.",
  folder: "That folder isn't in the list anymore.",
  either: "That file or folder isn't in the list anymore.",
};

/**
 * What a dialog last opened with, kept while it fades out, and a key that's
 * new each time it opens, so nothing chosen or typed before is left in it.
 */
export function useLastOpened<T>(now: T | null) {
  const [last, setLast] = useState({ now, shown: now, key: 0 });
  if (now !== last.now) {
    setLast({
      now,
      shown: now ?? last.shown,
      key: now === null ? last.key : last.key + 1,
    });
  }
  return last;
}

/** Renaming (a dialog, a sheet on phones) and the removal's confirmation. */
export function FileActionDialog({
  action,
  onDone,
  onClose,
}: {
  action: FileAction | null;
  onDone: () => void;
  onClose: () => void;
}) {
  const mine =
    action?.kind === "rename" || action?.kind === "remove" ? action : null;
  const { shown, key } = useLastOpened(mine);
  return (
    <Dialog open={mine !== null} onOpenChange={(open) => !open && onClose()}>
      {shown?.kind === "rename" && (
        <RenameDialog key={key} item={shown.item} onDone={onDone} />
      )}
      {shown?.kind === "remove" && (
        <RemoveDialog key={key} item={shown.item} onDone={onDone} />
      )}
    </Dialog>
  );
}

function RenameDialog({
  item,
  onDone,
}: {
  item: ManagedItem;
  onDone: () => void;
}) {
  const { appName } = useShell();
  const [name, setName] = useState(item.name);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await within15s(
        item.type === "folder"
          ? renameFolder({ folderId: item.id, name })
          : renameFile({ fileId: item.id, name }),
      );
      if (result.ok) {
        toast.success("Renamed.");
        onDone();
      } else if (result.error === "invalid-input") {
        setError(
          result.fieldErrors.name?.[0] ?? couldnt(`rename ${item.name}`, null),
        );
      } else if (result.error === "not-found") {
        // Someone removed it since the page loaded.
        toast.error(GONE[item.type]);
        onDone();
      } else {
        setError(couldnt(`rename ${item.name}`, null));
      }
    } catch (error) {
      setError(couldnt(`rename ${item.name}`, error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogContent
      title={item.type === "folder" ? "Rename folder" : "Rename file"}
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
          label={item.type === "folder" ? "Name" : `Name in ${appName}`}
          error={error}
          below={
            item.type === "file" && item.fromDrive ? (
              <span className={cn("text-fg-muted", TYPE.small)}>
                Name in Drive: {item.title}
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

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "2 files and 1 folder", leaving out what there's none of. */
const holds = ({ files, folders }: ManagedFolder) =>
  [files ? plural(files, "file") : "", folders ? plural(folders, "folder") : ""]
    .filter(Boolean)
    .join(" and ");

function removal(item: ManagedItem, appName: string): string {
  if (item.type === "folder") {
    const count = item.files + item.folders;
    return count === 0
      ? "Nothing is in it."
      : `Its ${holds(item)} ${count === 1 ? "comes" : "come"} out of Shared files too. The files stay in Google Drive, and nobody is notified.`;
  }
  if (item.uploaded) {
    return `Members won't see it in ${appName} anymore. It stays in the chapter's Drive, where anyone with its link can still open it. Nobody is notified.`;
  }
  return item.fromDrive
    ? `Members won't see it in ${appName} anymore. It stays in Google Drive, where anyone with its link can still open it. Nobody is notified.`
    : `Members won't see it in ${appName} anymore. The page or file at the link isn't changed. Nobody is notified.`;
}

function RemoveDialog({
  item,
  onDone,
}: {
  item: ManagedItem;
  onDone: () => void;
}) {
  const { appName } = useShell();
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    try {
      const result = await within15s<{ ok: boolean; error?: string }>(
        item.type === "folder"
          ? removeFolder({ folderId: item.id })
          : removeFile({ fileId: item.id }),
      );
      if (result.ok || result.error === "not-found") {
        toast.success("Removed from the list.");
        onDone();
      } else {
        toast.error(couldnt(`remove ${item.name}`, null));
      }
    } catch (error) {
      toast.error(couldnt(`remove ${item.name}`, error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogContent
      title={
        item.type === "folder"
          ? `Remove the ${item.name} folder?`
          : `Remove ${item.name}?`
      }
      description={removal(item, appName)}
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={busy}>Cancel</Button>
          </DialogClose>
          <Button variant="danger" busy={busy} onClick={remove}>
            {busy
              ? "Removing…"
              : item.type === "folder"
                ? "Remove folder"
                : "Remove file"}
          </Button>
        </>
      }
    />
  );
}
