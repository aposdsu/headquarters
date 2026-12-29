"use client";

import { useShell } from "@/app/(app)/_shell/nav";
import {
  Check,
  CircleAlert,
  Link as LinkIcon,
  Plus,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { FileUploadField } from "@/components/ui/file-upload-field";
import { Flash } from "@/components/ui/flash";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { TYPE } from "@/components/ui/type";
import { isSignedOut, reportAnswer } from "@/lib/signed-out";
import { cn, within15s } from "@/lib/utils";
import type { LinkCheck } from "@/server/shared-files/check";
import { UPLOAD_ACCEPT } from "@/server/shared-files/uploadable";
import type { ActionResult } from "@/server/actions/define";
import { addFile, finishUpload, startUpload, turnOnSharing } from "../actions";
import {
  CheckingLink,
  CheckRow,
  FoundFile,
  LinkFailure,
  LinkField,
  useLinkCheck,
  type PositionAccount,
} from "../link-check";
import { UploadProgress } from "../upload-progress";
import { isStuck, useDriveUpload } from "../use-drive-upload";
import { pickFromDrive, type PickerSetup } from "@/lib/google-picker";
import { saidKeptFirst } from "@/lib/kept-first";

// Add file: upload a file to the chapter's Drive, or attach a link. A pasted
// link is checked as a stranger would open it before "Add file" turns on, and
// people who hold a position with its own chapter Google account can fill the
// link with Google's file picker instead. Switching sides clears the other,
// and closing the dialog gives up an upload that wasn't added.

/** Checks a link through the route, so a slow check never holds up the next one. */
async function checkLink(input: {
  url: string;
  accessToken?: string;
}): Promise<ActionResult<LinkCheck>> {
  const response = await fetch("/api/shared-files/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await response.json()) as ActionResult<LinkCheck>;
}

const FAILED = "Couldn't add the file. Try again.";

export function AddFileButton({
  accounts,
  picker,
  folderId,
}: {
  accounts: PositionAccount[];
  picker: PickerSetup | null;
  /** The folder files are added to; null is the top level. */
  folderId: string | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="primary"
        className="max-md:flex-1"
        onClick={() => setOpen(true)}
      >
        <Plus aria-hidden className="text-white" />
        Add file
      </Button>
      {open && (
        <AddFileDialog
          accounts={accounts}
          picker={picker}
          folderId={folderId}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function AddFileDialog({
  accounts,
  picker,
  folderId,
  onClose,
}: {
  accounts: PositionAccount[];
  picker: PickerSetup | null;
  folderId: string | null;
  onClose: () => void;
}) {
  const { appName } = useShell();
  const [side, setSide] = useState<"upload" | "link">("upload");
  const { upload, begin, retry, arrived, fail, finish, clear, keep } =
    useDriveUpload(startUpload);
  // One id for this dialog, so a double submit adds one file.
  const [id] = useState(() => crypto.randomUUID());
  const [name, setName] = useState("");
  /** The name the file or page came with. */
  const [ownName, setOwnName] = useState("");
  const [nameError, setNameError] = useState<string>();
  const [adding, setAdding] = useState(false);
  const field = useLinkCheck<LinkCheck>({
    check: checkLink,
    share: turnOnSharing,
    pick: pickFromDrive,
    onFound: (found) => {
      if (found.status === "passed") cameWith(found.file.title);
    },
  });

  function cameWith(title: string) {
    setName(title);
    setOwnName(title);
  }

  function switchTo(next: "upload" | "link") {
    clear();
    field.change("", false);
    cameWith("");
    setNameError(undefined);
    setSide(next);
  }

  function chooseUpload(file: File) {
    // Its name without the extension, as long as a name in the app can be.
    cameWith(file.name.replace(/\.[^.]+$/, "").slice(0, 200));
    setNameError(undefined);
    void begin(file);
  }

  function added(result: { keptFirst?: true }) {
    if (!saidKeptFirst(result)) {
      toast.success(`Added ${name.trim()}. Members will be notified.`);
    }
    onClose();
  }

  async function addUpload() {
    const driveFileId = await finish();
    if (!driveFileId) return;
    const result = await within15s(
      finishUpload({ driveFileId, name, folderId }),
      // Google can be out of reach, and then nothing is saved yet.
      { read: true },
    );
    if (result.ok) {
      if (result.data.status !== "added") return fail(result.data.status);
      reportAnswer(result);
      keep();
      added(result);
    } else if (result.error === "invalid-input" && result.fieldErrors.name) {
      setNameError(result.fieldErrors.name[0]);
    } else if (
      result.error === "invalid-input" ||
      result.error === "not-found"
    ) {
      toast.error(FAILED);
    } else if (!isSignedOut(result)) {
      field.cant();
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    if (canAdd) await save();
  }

  async function save() {
    if (busy) return;
    if (!name.trim()) {
      setNameError("Give the file a name.");
      return;
    }
    setNameError(undefined);
    setAdding(true);
    try {
      if (side === "upload") {
        await addUpload();
        return;
      }
      const result = await within15s(
        addFile({
          id,
          url: field.link,
          name,
          accessToken: field.accessToken,
          folderId,
        }),
      );
      if (result.ok) {
        added(result);
      } else if (result.error === "invalid-input") {
        if (result.fieldErrors.name) setNameError(result.fieldErrors.name[0]);
        else await field.again();
      } else if (!isSignedOut(result)) {
        field.cant();
      }
    } catch {
      toast.error(FAILED);
    } finally {
      setAdding(false);
    }
  }

  const { result, shown, turningOn } = field;
  const passed = result?.status === "passed" ? result : null;
  const busy = adding || turningOn || field.opening;
  const interrupt = (e: Event) => busy && e.preventDefault();
  const canAdd = side === "upload" ? upload.state === "ready" : passed !== null;
  const cant = shown.state === "cant" || upload.state === "cant";
  // A file HQ takes is on its way or there, so it can be named.
  const sending =
    !cant &&
    ["uploading", "ready", "stopped", "unavailable", "too-fast"].includes(
      upload.state,
    );
  // Nothing left to do but close it.
  const over = cant || isStuck(upload);

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent
        title="Add file"
        // Closing over an upload or a checked link adds nothing, so it doesn't
        // ask. A name typed over the file's own does.
        changed={!over && (sending || passed !== null) && name !== ownName}
        onInteractOutside={interrupt}
        onEscapeKeyDown={interrupt}
        onOpenAutoFocus={(e) => {
          // On phones the device's file chooser comes next, so the title.
          e.preventDefault();
          const dialog = e.currentTarget as HTMLElement;
          const title = dialog.querySelector<HTMLElement>("h2")!;
          title.tabIndex = -1;
          const link = dialog.querySelector<HTMLElement>("[data-choose-file]");
          (link?.offsetParent ? link : title).focus();
        }}
        hideX={over}
        footer={
          over ? (
            <Button onClick={onClose}>Close</Button>
          ) : (
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Cancel</Button>
              </DialogClose>
              {result?.status === "not-shared" ? (
                <Button
                  variant="primary"
                  busy={turningOn}
                  onClick={field.turnOn}
                >
                  {turningOn ? "Turning on…" : "Turn on link sharing"}
                </Button>
              ) : (
                <Button
                  type="submit"
                  form="add-file-form"
                  variant="primary"
                  busy={adding}
                  disabled={!canAdd}
                >
                  {adding ? "Adding…" : "Add file"}
                </Button>
              )}
            </>
          )
        }
      >
        <form
          id="add-file-form"
          noValidate
          onSubmit={add}
          className="flex flex-col gap-4"
        >
          {cant && (
            <Flash variant="danger">
              <span className="block font-semibold">
                You can&apos;t add files right now.
              </span>
              <span className="block">
                Ask an admin if you think you should.
              </span>
            </Flash>
          )}
          {!cant && (
            <SegmentedControl
              label="Add a file by"
              fill
              value={side}
              disabled={busy}
              options={[
                { value: "upload", label: "Upload", icon: Upload },
                { value: "link", label: "Link", icon: LinkIcon },
              ]}
              onChange={switchTo}
            />
          )}
          {!cant && side === "upload" && upload.state === "empty" && (
            <FileUploadField
              id="add-file-upload"
              label="File"
              hint="PDFs, images, and Word, Excel and PowerPoint files, up to 50 MB."
              accept={UPLOAD_ACCEPT}
              file={null}
              onChoose={chooseUpload}
              onRemove={clear}
            />
          )}
          {!cant && upload.state !== "empty" && (
            <UploadProgress
              upload={upload}
              // A file that's all in Drive only needs adding.
              onRetry={() =>
                void (upload.state === "too-fast" && arrived()
                  ? save()
                  : retry())
              }
              onChoose={chooseUpload}
            />
          )}
          {!cant && side === "link" && (
            <LinkField
              id="file-link"
              placeholder="Paste a link to a file or page"
              field={field}
              accounts={accounts}
              picker={picker}
              busy={busy}
            />
          )}

          {shown.state === "checking" && <CheckingLink />}

          {passed && (
            <div className="flex flex-col gap-4">
              <FoundFile {...passed.file} />
              <div className="flex flex-col gap-2">
                <CheckRow
                  icon={Check}
                  tone="success"
                  title="Anyone can open it"
                  detail={passed.turnedOn ? "Turned on by the app." : undefined}
                />
                {passed.outsideDrive && (
                  <CheckRow
                    icon={CircleAlert}
                    tone="attention"
                    title="This file isn't in the chapter's Drive."
                    detail="If its owner deletes it or stops sharing it, it stops opening."
                  />
                )}
              </div>
            </div>
          )}

          {(passed || sending) && (
            <>
              <Field
                id="file-name"
                label={`Name in ${appName}`}
                hint={`Only changes the name in ${appName}.`}
                error={nameError}
              >
                {(props) => (
                  <input
                    {...props}
                    data-kept-about={
                      "file" in upload ? upload.file.name : field.link
                    }
                    value={name}
                    maxLength={200}
                    onChange={(e) => setName(e.target.value)}
                    className={fieldClass(nameError)}
                  />
                )}
              </Field>
              <p className={cn("text-fg-muted", TYPE.small)}>
                {sending &&
                  "The app keeps it in the chapter's Drive, where anyone with the link can open it. "}
                Every member gets a notification.
              </p>
            </>
          )}

          {result && <LinkFailure result={result} />}

          {result?.status === "already-added" && (
            <CheckRow
              icon={CircleAlert}
              tone="danger"
              title="It's already in shared files."
              detail={`Added by ${result.addedBy} on ${result.addedOn}${result.folder ? `, in ${result.folder}` : ""}.`}
            >
              <Link
                href={result.href}
                onClick={onClose}
                className={cn("mt-1 inline-block text-link", TYPE.small)}
              >
                Show it
              </Link>
            </CheckRow>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
