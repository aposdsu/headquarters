"use client";

import { Plus, Upload, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { MoneyInput } from "@/components/money-field";
import { useKeptRows } from "@/components/signed-out/use-kept-rows";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { TYPE } from "@/components/ui/type";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { keySaved } from "@/lib/kept-rows";
import { moneyText, readMoney } from "@/lib/money";
import { renderSquare, startCrop } from "@/lib/photo-crop";
import { cn, within15s } from "@/lib/utils";
import { FormButtons } from "../members/form-buttons";
import { deleteItem, saveItem, startPhotoUpload } from "./actions";
import { itemVersion } from "./item-version";
import { ItemPhoto } from "./parts";

// The item form: name, an optional square photo, an optional description, a
// price for each size (or one price with "One size only"), and whether it
// shows in the store. The photo uploads as soon as it's chosen and is kept
// only when the form is saved.

export type SavedItem = {
  id: string;
  name: string;
  description: string | null;
  hidden: boolean;
  photoFileId: string | null;
  photoUrl: string | null;
  sizes: { size: string; priceCents: number }[];
  hasOrders: boolean;
};

type Row = { key: string; size: string; price: string };
type RowError = { at: "size" | "price"; message: string };
type Errors = {
  name?: string;
  sizes?: string;
  rows?: Record<number, RowError>;
  photo?: string;
  form?: string;
};
type Photo =
  | { kind: "saved" }
  | { kind: "new"; fileId: string; preview: string }
  | { kind: "removed" };

/** Square photos are saved at this many pixels a side. */
const PHOTO_PIXELS = 800;
// Placeholder copy, not yet worded by the designer.
const NOT_SAVED = "Couldn't save the item. Try again.";
const PHOTO_FAILED = "The photo didn't upload. Try again.";

const newRow = (): Row => ({
  key: crypto.randomUUID(),
  size: "",
  price: "",
});

const sizeName = (row: { size: string }) => row.size.trim().toLowerCase();

function check(name: string, oneSize: boolean, rows: Row[]): Errors {
  const errors: Errors = {};
  if (!name.trim()) errors.name = "Enter the item's name.";
  const used = new Set<string>();
  const bad: Record<number, RowError> = {};
  rows.forEach((r, i) => {
    const size = r.size.trim().toLowerCase();
    const cents = readMoney(r.price);
    if (!oneSize && !size) bad[i] = { at: "size", message: "Enter a size." };
    else if (!oneSize && used.has(size)) {
      bad[i] = { at: "size", message: "Each size can be listed once." };
    } else if (typeof cents !== "number") {
      bad[i] = { at: "price", message: cents.error };
    }
    used.add(size);
  });
  if (Object.keys(bad).length) errors.rows = bad;
  if (!oneSize && rows.length === 0) errors.sizes = "Add a price.";
  return errors;
}

export function ItemForm({ saved }: { saved: SavedItem | null }) {
  // The page is kept for when the member comes back, so after an item is
  // created an empty form, with a new key, waits for the next one.
  const [round, setRound] = useState(0);
  return (
    <Form
      // An item's form starts again from what's saved when that changes.
      key={`${round} ${itemVersion(saved)}`}
      saved={saved}
      created={() => setRound((r) => r + 1)}
    />
  );
}

function Form({
  saved,
  created,
}: {
  saved: SavedItem | null;
  created: () => void;
}) {
  const router = useRouter();
  const [id] = useState(() => saved?.id ?? crypto.randomUUID());
  const startsOneSize =
    saved?.sizes.length === 1 && saved.sizes[0]!.size === "";
  const [name, setName] = useState(saved?.name ?? "");
  const [description, setDescription] = useState(saved?.description ?? "");
  const [shown, setShown] = useState(!(saved?.hidden ?? false));
  const [oneSize, setOneSize] = useState(startsOneSize);
  const savedRows: Row[] =
    saved && !startsOneSize
      ? keySaved(
          saved.sizes.map((s) => ({
            size: s.size,
            price: moneyText(s.priceCents),
          })),
          sizeName,
        )
      : [];
  const [rows, setRows] = useState<Row[]>(() =>
    savedRows.length ? savedRows : [newRow()],
  );
  const sizesBox = useRef<HTMLUListElement>(null);
  const [single, setSingle] = useState(
    startsOneSize ? moneyText(saved!.sizes[0]!.priceCents) : "",
  );
  const [photo, setPhoto] = useState<Photo>({ kind: "saved" });
  const [uploading, setUploading] = useState(false);
  const [reported, setErrors] = useState<Errors>({});
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const { keep, showLatest, leave, refused } = useKeptPage();
  const [changed, setChanged] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const focusRefused = useRefusedField();
  const fileInput = useRef<HTMLInputElement>(null);
  const back = saved ? `/store/${saved.id}` : "/store";

  const priced = oneSize ? [{ key: "one", size: "", price: single }] : rows;

  // After a submit, the fields are checked again as they change; the
  // server's refusals show as sent until the next submit.
  const errors: Errors = checked
    ? {
        ...check(name, oneSize, priced),
        photo: reported.photo,
        form: reported.form,
      }
    : reported;

  // Leaving the page with changes asks first.
  useEffect(() => {
    if (!changed || saving) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [changed, saving]);

  const edit =
    <T,>(set: (v: T) => void) =>
    (v: T) => {
      set(v);
      setChanged(true);
    };

  useKeptRows(sizesBox, {
    label: "Sizes and prices",
    rows,
    saved: savedRows,
    nameOf: sizeName,
    onRestore: edit(setRows),
  });

  async function choosePhoto(file: File) {
    setErrors((e) => ({ ...e, photo: undefined }));
    setUploading(true);
    keep();
    try {
      const bitmap = await createImageBitmap(file);
      const blob = await renderSquare(
        bitmap,
        startCrop(bitmap),
        PHOTO_PIXELS,
        Math.min(PHOTO_PIXELS, bitmap.width, bitmap.height),
      );
      bitmap.close();
      const link = await within15s(
        startPhotoUpload({
          kind: "store-photo",
          contentType: "image/jpeg",
          size: blob.size,
          belongsToType: "store-item",
          belongsToId: id,
        }),
        { read: true },
      );
      if (!link.ok) {
        if (refused(link.error)) return;
        const reason =
          link.error === "invalid-input" ? link.fieldErrors.size?.[0] : null;
        setErrors((e) => ({ ...e, photo: reason ?? PHOTO_FAILED }));
        return;
      }
      const put = await fetch(link.data.url, {
        method: "PUT",
        body: blob,
        headers: { "content-type": "image/jpeg" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!put.ok) throw new Error(`Upload answered ${put.status}.`);
      if (photo.kind === "new") URL.revokeObjectURL(photo.preview);
      setPhoto({
        kind: "new",
        fileId: link.data.fileId,
        preview: URL.createObjectURL(blob),
      });
      setChanged(true);
    } catch {
      setErrors((e) => ({
        ...e,
        // Placeholder copy, not yet worded by the designer.
        photo: "Choose a photo: a JPG, PNG, HEIC or WebP file.",
      }));
    } finally {
      setUploading(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving || uploading) return;
    const found = check(name, oneSize, priced);
    setChecked(true);
    setErrors(found);
    if (found.name) return focusField("name");
    if (found.rows) {
      const i = priced.findIndex((_, at) => found.rows![at]);
      return focusField(oneSize ? "price" : `${found.rows[i]!.at}-${i}`);
    }
    if (found.sizes) return;
    setSaving(true);
    keep();
    try {
      const result = await within15s(
        saveItem({
          ...(saved ? { itemId: saved.id } : { id }),
          name: name.trim(),
          description: description.trim() || null,
          hidden: !shown,
          photoFileId:
            photo.kind === "saved" ? (saved?.photoFileId ?? null) : null,
          ...(photo.kind === "new" && { newPhotoFileId: photo.fileId }),
          sizes: priced.map((r) => ({ size: r.size.trim(), price: r.price })),
        }),
      );
      if (result.ok) {
        setChanged(false);
        toast.success(saved ? "Saved." : "Item created.");
        startTransition(() => {
          if (saved) setSaving(false);
          else created();
          showLatest();
          router.push(`/store/${result.data.id}`);
        });
        return;
      }
      if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setChecked(false);
        setErrors({
          name: f.name?.[0],
          sizes: f.sizes?.[0],
          photo: f.photoFileId?.[0] ?? f.fileId?.[0],
          form: f[""]?.[0],
        });
        focusRefused(
          f.name
            ? "name"
            : f.photoFileId || f.fileId
              ? "photo"
              : !f.sizes
                ? "refused"
                : oneSize
                  ? "price"
                  : "size-0",
        );
      } else if (!refused(result.error)) {
        toast.error(NOT_SAVED);
      }
    } catch {
      toast.error(NOT_SAVED);
    }
    setSaving(false);
  }

  async function remove() {
    if (!saved) return;
    setDeleting(true);
    keep();
    try {
      const result = await within15s(deleteItem({ itemId: saved.id }));
      if (result.ok) {
        leave();
        setChanged(false);
        // Placeholder copy, not yet worded by the designer.
        toast.success("Item deleted.");
        router.push("/store");
        return;
      }
      if (!refused(result.error)) {
        toast.error(
          result.error === "invalid-input"
            ? (result.fieldErrors[""]?.[0] ?? NOT_SAVED)
            : NOT_SAVED,
        );
      }
    } catch {
      toast.error(NOT_SAVED);
    }
    setDeleting(false);
    setConfirmDelete(false);
  }

  const previewUrl =
    photo.kind === "new"
      ? photo.preview
      : photo.kind === "saved"
        ? (saved?.photoUrl ?? null)
        : null;

  return (
    <form onSubmit={submit} noValidate>
      <KeptNotice thing="item" busy={saving} />
      {errors.form && (
        <p
          id="refused"
          tabIndex={-1}
          role="alert"
          className="mb-4 text-danger-fg"
        >
          {errors.form}
        </p>
      )}
      <div className="flex flex-col gap-4">
        <Field id="name" label="Name" error={errors.name}>
          {(props) => (
            <input
              {...props}
              value={name}
              onChange={(e) => edit(setName)(e.target.value)}
              maxLength={80}
              autoComplete="off"
              className={fieldClass(errors.name)}
            />
          )}
        </Field>

        <div>
          <span className="block font-semibold">
            Photo <span className="font-normal text-fg-muted">(Optional)</span>
          </span>
          <div className="mt-2 flex items-center gap-3">
            <ItemPhoto
              url={previewUrl}
              className="size-24 rounded-md outline outline-1 -outline-offset-1 outline-border-muted"
            />
            <div className="flex flex-wrap gap-2">
              {/* The button opens it, so nobody meets it as a second control. */}
              <input
                ref={fileInput}
                id="photo"
                type="file"
                accept="image/*"
                aria-label="Photo"
                className="hidden"
                onChange={(e) => {
                  const chosen = e.target.files?.[0];
                  e.target.value = "";
                  if (chosen) void choosePhoto(chosen);
                }}
              />
              <Button
                busy={uploading}
                aria-describedby={errors.photo && "photo-error"}
                onClick={() => fileInput.current?.click()}
              >
                <Upload aria-hidden />
                {/* Placeholder copy, not yet worded by the designer. */}
                {uploading
                  ? "Uploading…"
                  : previewUrl
                    ? "Change photo"
                    : "Add photo"}
              </Button>
              {previewUrl && !uploading && (
                <Button
                  variant="invisible"
                  onClick={() => {
                    if (photo.kind === "new")
                      URL.revokeObjectURL(photo.preview);
                    setPhoto({ kind: "removed" });
                    setChanged(true);
                  }}
                >
                  {/* Placeholder copy, not yet worded by the designer. */}
                  Remove photo
                </Button>
              )}
            </div>
          </div>
          {errors.photo && (
            <FieldError id="photo-error">{errors.photo}</FieldError>
          )}
        </div>

        <Field id="description" label="Description" optional>
          {(props) => (
            <textarea
              {...props}
              value={description}
              onChange={(e) => edit(setDescription)(e.target.value)}
              maxLength={2000}
              rows={4}
              className={cn(
                fieldClass(),
                "h-auto min-h-24 py-2 md:h-auto lg:h-auto",
              )}
            />
          )}
        </Field>

        <div>
          {oneSize ? (
            <Field
              id="price"
              label="Price"
              error={errors.rows?.[0]?.message ?? errors.sizes}
            >
              {(props) => (
                <MoneyInput
                  {...props}
                  value={single}
                  onChange={edit(setSingle)}
                />
              )}
            </Field>
          ) : (
            <>
              {/* Not the list's label: each row's own "Size" and "Price"
                  fields name what they are. */}
              <span className="block font-semibold">Sizes and prices</span>
              <ul
                ref={sizesBox}
                className="mt-2 rounded-md border border-border-default bg-canvas"
              >
                {rows.map((r, i) => {
                  const error = errors.rows?.[i];
                  const wrong = (at: RowError["at"]) =>
                    error?.at === at
                      ? ({
                          "aria-invalid": true,
                          "aria-describedby": `size-${i}-error`,
                        } as const)
                      : {};
                  return (
                    <li
                      key={r.key}
                      className="border-border-muted px-3 py-2 not-first:border-t"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          id={`size-${i}`}
                          aria-label="Size"
                          value={r.size}
                          maxLength={20}
                          autoComplete="off"
                          aria-describedby={
                            i === 0 && errors.sizes ? "sizes-error" : undefined
                          }
                          {...wrong("size")}
                          onChange={(e) =>
                            edit(setRows)(
                              rows.map((x) =>
                                x.key === r.key
                                  ? { ...x, size: e.target.value }
                                  : x,
                              ),
                            )
                          }
                          className={cn(
                            fieldClass(
                              error?.at === "size" ? error.message : undefined,
                            ),
                            "w-[120px]",
                          )}
                        />
                        <MoneyInput
                          id={`price-${i}`}
                          {...wrong("price")}
                          aria-label="Price"
                          inRow
                          value={r.price}
                          onChange={(price) =>
                            edit(setRows)(
                              rows.map((x) =>
                                x.key === r.key ? { ...x, price } : x,
                              ),
                            )
                          }
                        />
                        <Button
                          variant="invisible"
                          size="icon"
                          // Placeholder copy, not yet worded by the designer.
                          aria-label={`Remove ${r.size || `row ${i + 1}`}`}
                          disabled={rows.length === 1}
                          onClick={() =>
                            edit(setRows)(rows.filter((x) => x.key !== r.key))
                          }
                        >
                          <X aria-hidden />
                        </Button>
                      </div>
                      {error && (
                        <FieldError id={`size-${i}-error`}>
                          {error.message}
                        </FieldError>
                      )}
                    </li>
                  );
                })}
              </ul>
              <Button
                className="mt-2"
                onClick={() => edit(setRows)([...rows, newRow()])}
              >
                <Plus aria-hidden />
                Add size
              </Button>
              {errors.sizes && (
                <FieldError id="sizes-error">{errors.sizes}</FieldError>
              )}
            </>
          )}
          <CheckboxRow
            className="mt-2"
            checked={oneSize}
            onCheckedChange={edit(setOneSize)}
          >
            One size only
          </CheckboxRow>
        </div>

        <label className="flex items-center justify-between gap-4">
          <span className="font-semibold">Show in the store</span>
          <Switch checked={shown} onCheckedChange={edit(setShown)} />
        </label>
      </div>

      {saved &&
        (saved.hasOrders ? (
          <p className={cn("mt-6 text-fg-muted", TYPE.small)}>
            This item has orders, so it can be hidden but not deleted.
          </p>
        ) : (
          <Button
            variant="danger-outline"
            className="mt-6"
            onClick={() => setConfirmDelete(true)}
          >
            Delete item…
          </Button>
        ))}

      <FormButtons
        submit={saved ? "Save changes" : "Create item"}
        busy={saving}
        busyLabel={saved ? "Saving…" : "Creating…"}
        disabled={uploading}
        onCancel={() => (changed ? setLeaving(true) : router.push(back))}
      />

      <Dialog open={leaving} onOpenChange={setLeaving}>
        <DialogContent
          title="Leave without saving?"
          description="Your changes won't be saved."
          footer={
            <>
              <DialogClose asChild>
                <Button>Keep editing</Button>
              </DialogClose>
              <Button variant="danger" onClick={() => router.push(back)}>
                Leave
              </Button>
            </>
          }
        />
      </Dialog>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent
          // Placeholder copy, not yet worded by the designer.
          title="Delete this item?"
          description="It's removed from the store. Nobody has ordered it."
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={deleting}>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={deleting}
                onClick={() => void remove()}
              >
                Delete item
              </Button>
            </>
          }
        />
      </Dialog>
    </form>
  );
}
