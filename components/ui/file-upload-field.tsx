"use client";

import { CircleAlert, FileSpreadsheet, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { focusField } from "@/lib/focus-field";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { TYPE } from "./type";

// The file upload field for one file: a button on phones, a drop area on tablets and desktops, and once
// a file is chosen, a row with Replace and a trash button.

export type ChosenFile = { name: string; detail: string };

export function FileUploadField({
  id,
  label,
  hint,
  accept,
  file,
  error,
  onChoose,
  onRemove,
  preview,
}: {
  id: string;
  label: string;
  hint: ReactNode;
  accept: string;
  file: ChosenFile | null;
  /** Why the last file couldn't be used. */
  error?: string;
  onChoose: (file: File) => void;
  onRemove: () => void;
  /** In place of the file's icon, such as an image's crop. */
  preview?: ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const pick = () => input.current?.click();
  const describedBy = `${id}-label ${id}-hint${error ? ` ${id}-error` : ""}`;

  // Choosing or removing a file here takes away the button that did it, and can
  // do it twice when the file is then refused. Once the member has moved on, a
  // file that comes or goes leaves the focus alone.
  const hasFile = Boolean(file);
  const root = useRef<HTMLDivElement>(null);
  const changedHere = useRef(false);
  useEffect(() => {
    if (changedHere.current && document.activeElement === document.body)
      focusField(id);
  }, [hasFile, id]);
  useEffect(() => {
    const movedOn = (e: Event) => {
      const to = e.target as Element;
      // A crop window opened by the choice isn't moving on.
      if (!root.current?.contains(to) && !to.closest("[role=dialog]"))
        changedHere.current = false;
    };
    document.addEventListener("focusin", movedOn);
    document.addEventListener("pointerdown", movedOn);
    return () => {
      // The app can keep a page that was left, and show it again.
      changedHere.current = false;
      document.removeEventListener("focusin", movedOn);
      document.removeEventListener("pointerdown", movedOn);
    };
  }, []);

  const choose = (chosen?: File) => {
    if (!chosen) return;
    changedHere.current = true;
    onChoose(chosen);
  };
  return (
    <div ref={root}>
      <label id={`${id}-label`} htmlFor={id} className="sr-only">
        {label}
      </label>
      <p id={`${id}-hint`} className={cn("mt-1 text-fg-muted", TYPE.small)}>
        {hint}
      </p>
      {/* The buttons open it, so nobody meets it as a second control. */}
      <input
        ref={input}
        id={id}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const chosen = e.target.files?.[0];
          e.target.value = "";
          choose(chosen);
        }}
      />
      {!file && (
        <div className="mt-2">
          <Button
            className="w-full md:hidden"
            aria-describedby={describedBy}
            onClick={pick}
          >
            <Upload aria-hidden />
            Choose file
          </Button>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(false);
              choose(e.dataTransfer.files[0]);
            }}
            className={cn(
              "hidden flex-col items-center gap-2 rounded-md border p-6 text-center md:flex",
              over
                ? "border-accent-emphasis bg-accent-muted"
                : "border-dashed border-border-field bg-canvas-subtle",
            )}
          >
            <Upload aria-hidden className="size-6 text-fg-muted" />
            <p>
              {over ? (
                "Drop to upload"
              ) : (
                <>
                  Drag a file here or{" "}
                  <button
                    type="button"
                    data-choose-file
                    aria-describedby={describedBy}
                    onClick={pick}
                    className="text-link underline"
                  >
                    choose a file
                  </button>
                </>
              )}
            </p>
          </div>
        </div>
      )}
      {file && (
        <ul className="mt-2 overflow-hidden rounded-md border border-border-default">
          <li className="flex flex-wrap items-center gap-3 px-4 py-3">
            {preview ?? (
              <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-canvas-subtle outline outline-1 -outline-offset-1 outline-border-muted">
                <FileSpreadsheet aria-hidden className="size-4 text-fg-muted" />
              </span>
            )}
            <span className="min-w-20 flex-1">
              <span className={cn("block truncate", TYPE.itemTitle)}>
                {file.name}
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {file.detail}
              </span>
            </span>
            <Button size="small" aria-describedby={describedBy} onClick={pick}>
              Replace
            </Button>
            <Button
              variant="invisible"
              size="icon"
              aria-label={`Remove ${file.name}`}
              onClick={() => {
                changedHere.current = true;
                onRemove();
              }}
            >
              <Trash2 aria-hidden className="text-fg-muted" />
            </Button>
          </li>
        </ul>
      )}
      {error && (
        <p
          id={`${id}-error`}
          role="alert"
          className={cn("mt-2 flex gap-2 text-danger-fg", TYPE.small)}
        >
          <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}
