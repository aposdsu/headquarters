"use client";

import { Pencil } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useState } from "react";
import { toast } from "sonner";
import { Button, buttonClass } from "@/components/ui/button";
import { Field, fieldClass, FieldError } from "@/components/ui/field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { StatusLabel } from "@/components/ui/status-label";
import { saidKeptFirst } from "@/lib/kept-first";
import { money } from "@/lib/money";
import { priceRange } from "@/lib/store";
import { cn, within15s } from "@/lib/utils";
import { order } from "../actions";
import { ItemPhoto } from "../parts";

// An item, and the form to order it: a size (segments for 2 to 4, a select
// for more, none for one size only), a quantity, and "Order". The order is
// unpaid until the store manager marks it paid.

type Item = {
  id: string;
  name: string;
  description: string | null;
  hidden: boolean;
  photoUrl: string | null;
  sizes: { size: string; priceCents: number }[];
};

const CHOOSE_SIZE = "Choose a size.";
// Placeholder copy, not yet worded by the designer.
const NOT_ORDERED = "Couldn't place your order. Try again.";

export function ItemView({ item, canEdit }: { item: Item; canEdit: boolean }) {
  const router = useRouter();
  const oneSize = item.sizes.length === 1 && item.sizes[0]!.size === "";
  const [size, setSize] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [errors, setErrors] = useState<{ size?: string; quantity?: string }>(
    {},
  );
  const [busy, setBusy] = useState(false);
  // One key per order, so a double press places one.
  const [key, setKey] = useState(() => crypto.randomUUID());

  const chosen = item.sizes.find((s) => s.size === size);
  const count = Number(quantity);
  const each = oneSize ? item.sizes[0]!.priceCents : chosen?.priceCents;
  const label =
    each !== undefined && Number.isInteger(count) && count > 1
      ? `Order ${count} for ${money(each * count)}`
      : "Order";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!oneSize && !chosen) {
      setErrors({ size: CHOOSE_SIZE });
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const result = await within15s(
        order({ id: key, itemId: item.id, size, quantity }),
      );
      if (result.ok) {
        saidKeptFirst(result);
        // The page is kept for when the member comes back, so it's left
        // ready for another order, under a new key.
        startTransition(() => {
          setBusy(false);
          setKey(crypto.randomUUID());
          router.push(`/store/orders/${result.data.id}`);
        });
        return;
      }
      if (result.error === "invalid-input") {
        setErrors({
          size: result.fieldErrors.size?.[0],
          quantity: result.fieldErrors.quantity?.[0],
        });
      } else if (result.error === "not-found") {
        // Placeholder copy, not yet worded by the designer.
        toast.error("This item isn't in the store anymore.");
      } else {
        toast.error(NOT_ORDERED);
      }
      setBusy(false);
    } catch {
      toast.error(NOT_ORDERED);
      setBusy(false);
    }
  }

  const orderButton = (bar: boolean) => (
    <Button
      type="submit"
      form="order-form"
      variant="primary"
      size={bar ? "bar" : "control"}
      busy={busy}
      className={bar ? "flex-1 md:flex-none" : "w-full"}
    >
      {busy ? "Ordering…" : label}
    </Button>
  );
  const edit = canEdit && (
    <Link
      href={`/store/${item.id}/edit`}
      className={buttonClass("default", "control", "self-start lg:hidden")}
    >
      <Pencil aria-hidden />
      Edit item
    </Link>
  );

  return (
    <>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_var(--side-column)] tablet-photo:grid-cols-[296px_minmax(0,1fr)]">
        <div className="flex flex-col gap-4 lg:col-start-2 lg:row-start-1 tablet-photo:col-start-1 tablet-photo:row-start-1">
          <div className="hidden lg:block">{orderButton(false)}</div>
          <div className="flex justify-center rounded-md bg-canvas-subtle lg:block lg:bg-transparent tablet-photo:block tablet-photo:bg-transparent">
            <ItemPhoto
              url={item.photoUrl}
              className="w-full max-w-[280px] rounded-md outline outline-1 -outline-offset-1 outline-border-muted lg:max-w-none tablet-photo:max-w-none"
            />
          </div>
          {canEdit && (
            <Link
              href={`/store/${item.id}/edit`}
              className={buttonClass(
                "invisible",
                "control",
                "hidden w-full justify-start lg:flex",
              )}
            >
              <Pencil aria-hidden />
              Edit item
            </Link>
          )}
        </div>
        <form
          id="order-form"
          onSubmit={submit}
          noValidate
          className="flex min-w-0 flex-col lg:col-start-1 lg:row-start-1 tablet-photo:col-start-2 tablet-photo:row-start-1"
        >
          <div className="flex flex-wrap items-center gap-2">
            <h1
              id="page-title"
              tabIndex={-1}
              className="text-xl leading-7 font-semibold lg:text-2xl lg:leading-8"
            >
              {item.name}
            </h1>
            {item.hidden && <StatusLabel>Hidden</StatusLabel>}
          </div>
          <p className="mt-1 tabular-nums">
            {each !== undefined ? money(each) : priceRange(item.sizes)}
          </p>
          {edit && <div className="mt-4 flex">{edit}</div>}
          {item.description && (
            <p className="mt-4 whitespace-pre-line">{item.description}</p>
          )}
          <div className="mt-4 flex flex-col gap-4">
            {!oneSize &&
              (item.sizes.length <= 4 ? (
                <div>
                  <span id="size-label" className="block font-semibold">
                    Size
                  </span>
                  <div className="mt-2">
                    <SegmentedControl
                      label="Size"
                      value={size}
                      onChange={(v) => {
                        setSize(v);
                        setErrors((e) => ({ ...e, size: undefined }));
                      }}
                      options={item.sizes.map((s) => ({
                        value: s.size,
                        label: s.size,
                      }))}
                      aria-describedby={errors.size ? "size-error" : undefined}
                    />
                  </div>
                  {errors.size && (
                    <FieldError id="size-error">{errors.size}</FieldError>
                  )}
                </div>
              ) : (
                <Field id="size" label="Size" error={errors.size}>
                  {(props) => (
                    <select
                      {...props}
                      value={size}
                      onChange={(e) => {
                        setSize(e.target.value);
                        setErrors((x) => ({ ...x, size: undefined }));
                      }}
                      className={cn(fieldClass(errors.size), "md:w-80")}
                    >
                      {/* Placeholder copy, not yet worded by the designer. */}
                      <option value="">Choose a size</option>
                      {item.sizes.map((s) => (
                        <option key={s.size} value={s.size}>
                          {s.size}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              ))}
            <Field id="quantity" label="Quantity" error={errors.quantity}>
              {(props) => (
                <input
                  {...props}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={20}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className={cn(fieldClass(errors.quantity), "w-18")}
                />
              )}
            </Field>
          </div>
        </form>
      </div>
      <div aria-hidden className="h-17.25 lg:hidden" />
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:justify-end md:px-6 lg:hidden"
      >
        {orderButton(true)}
      </div>
    </>
  );
}
