"use client";

import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { useKeptRows } from "@/components/signed-out/use-kept-rows";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { AccountTypeRow } from "@/server/account-types";
import type { GraduationOrder } from "@/server/graduation";
import { saveGraduationOrder } from "../../actions";

// The order "Graduate members" moves people along, and the status it gives
// them. Nothing is saved until "Save changes".

const rowsOf = (ids: string[]) => ids.map((id) => ({ key: id }));

export function GraduationOrderSection({
  types,
  saved,
}: {
  types: AccountTypeRow[];
  saved: GraduationOrder;
}) {
  const [order, setOrder] = useState(saved.accountTypeIds);
  // Null follows the last in the order, until another is chosen.
  const [chosen, setChosen] = useState(
    saved.graduatingTypeId === saved.accountTypeIds.at(-1)
      ? null
      : saved.graduatingTypeId,
  );
  const [saving, setSaving] = useState(false);

  const target = chosen ?? order.at(-1) ?? "";
  const byId = new Map(types.map((t) => [t.id, t]));
  const rest = types.filter((t) => !order.includes(t.id));

  const box = useRef<HTMLElement>(null);
  useKeptRows(box, {
    label: "Graduation order",
    rows: rowsOf(order),
    saved: rowsOf(saved.accountTypeIds),
    nameOf: () => "",
    // An account type kept may be gone.
    onRestore: (rows) =>
      setOrder(rows.map((r) => r.key).filter((id) => byId.has(id))),
  });

  function move(from: number, by: 1 | -1) {
    const next = [...order];
    [next[from], next[from + by]] = [next[from + by]!, next[from]!];
    setOrder(next);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const result = await within15s(
        saveGraduationOrder({
          accountTypeIds: order,
          graduatingTypeId: target || null,
        }),
      );
      if (!result.ok) throw new Error(result.error);
      toast.success("Saved.");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save your changes. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-8">
      <h2 className={TYPE.sectionTitle}>Graduation order</h2>
      <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
        The order Graduate members moves people along, like Potential New Member
        to Active to Alumni.
      </p>

      <section
        ref={box}
        aria-labelledby="graduation-order-box"
        className="mt-4 overflow-hidden rounded-md border border-border-default"
      >
        <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
          <h3 id="graduation-order-box" className={TYPE.sectionTitle}>
            Graduation order
          </h3>
          <span className="min-w-[22px] rounded-full bg-counter-bg px-[7px] text-center text-xs leading-5 font-medium tabular-nums">
            {order.length}
          </span>
        </div>
        <ol>
          {order.map((id, i) => {
            const name = byId.get(id)?.name ?? "";
            return (
              <li
                key={id}
                className="flex min-h-14 items-center gap-2 border-border-muted px-4 py-2 not-first:border-t lg:min-h-12"
              >
                <span aria-hidden className="text-fg-muted tabular-nums">
                  {i + 1}.
                </span>
                <span className={cn("min-w-0 flex-1 truncate", TYPE.itemTitle)}>
                  {name}
                </span>
                <Button
                  variant="invisible"
                  size="icon"
                  aria-label={`Move ${name} up`}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                >
                  <ArrowUp aria-hidden />
                </Button>
                <Button
                  variant="invisible"
                  size="icon"
                  aria-label={`Move ${name} down`}
                  disabled={i === order.length - 1}
                  onClick={() => move(i, 1)}
                >
                  <ArrowDown aria-hidden />
                </Button>
                <Button
                  variant="invisible"
                  size="icon"
                  aria-label={`Remove ${name} from the graduation order`}
                  className="-mr-2"
                  onClick={() => setOrder(order.filter((o) => o !== id))}
                >
                  <X aria-hidden />
                </Button>
              </li>
            );
          })}
        </ol>
      </section>

      {rest.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button className="mt-2">
              <Plus aria-hidden />
              Add an account type
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-48">
            {rest.map((t) => (
              <DropdownMenuItem
                key={t.id}
                onSelect={() => setOrder([...order, t.id])}
              >
                {t.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <div className="mt-4">
        <Field
          id="graduating-type"
          label="Graduating makes members"
          hint="The status members get when you graduate them. Usually the last in the order."
        >
          {(props) => (
            <select
              {...props}
              value={target}
              onChange={(e) => setChosen(e.target.value)}
              className={cn(fieldClass(), "md:w-80")}
            >
              <option value="" disabled>
                —
              </option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>

      <Button
        type="submit"
        variant="primary"
        size="control"
        busy={saving}
        className="mt-6"
      >
        {saving ? "Saving…" : "Save changes"}
      </Button>
    </form>
  );
}
