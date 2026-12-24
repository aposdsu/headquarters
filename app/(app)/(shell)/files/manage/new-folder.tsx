"use client";

import { FolderPlus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { saidKeptFirst } from "@/lib/kept-first";
import { within15s } from "@/lib/utils";
import { createFolder } from "../actions";
import { FAILED, GONE } from "../file-actions";

// New folder: a name, and it's made in the folder the page shows. A folder is
// HQ's own way of grouping files, so nothing is made in Google Drive.

type Parent = { id: string; name: string };

export function NewFolderButton({ parent }: { parent: Parent | null }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        className="max-md:order-last max-md:flex-1"
        onClick={() => setOpen(true)}
      >
        <FolderPlus aria-hidden />
        New folder
      </Button>
      {open && (
        <NewFolderDialog parent={parent} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function NewFolderDialog({
  parent,
  onClose,
}: {
  parent: Parent | null;
  onClose: () => void;
}) {
  // One id for this dialog, so a double submit makes one folder.
  const [id] = useState(() => crypto.randomUUID());
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!name.trim()) {
      setError("Give the folder a name.");
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      const result = await within15s(
        createFolder({ id, parentId: parent?.id ?? null, name }),
      );
      if (result.ok) {
        if (!saidKeptFirst(result)) {
          toast.success("Folder created.");
        }
        onClose();
      } else if (result.error === "invalid-input") {
        setError(result.fieldErrors.name?.[0] ?? FAILED);
      } else {
        setError(result.error === "not-found" ? GONE.folder : FAILED);
      }
    } catch {
      setError(FAILED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent
        title="New folder"
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              type="submit"
              form="new-folder"
              busy={busy}
            >
              {busy ? "Creating…" : "Create folder"}
            </Button>
          </>
        }
      >
        <form id="new-folder" onSubmit={create} noValidate>
          <Field
            id="new-folder-name"
            label="Name"
            hint={parent ? `It goes in ${parent.name}.` : undefined}
            error={error}
          >
            {(props) => (
              <input
                {...props}
                autoFocus
                value={name}
                maxLength={200}
                onChange={(e) => setName(e.target.value)}
                className={fieldClass(error)}
              />
            )}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
