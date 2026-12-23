"use client";

import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { useRef, useState, type RefObject } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { useRefusedSave } from "@/components/refused-save";
import { useKeptRows } from "@/components/signed-out/use-kept-rows";
import { Button, wrapsLabel } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { AccountTypeRow } from "@/server/account-types";
import type { GraduationOrder } from "@/server/graduation";
import { saveGraduationOrder } from "../../actions";

// The order "Graduate members" moves people along. Nothing is saved until
// "Save changes".

const same = (a: string[], b: string[]) => a.join() === b.join();
const rowsOf = (ids: string[]) => ids.map((id) => ({ key: id }));

type Props = { types: AccountTypeRow[]; saved: GraduationOrder };

/** Starts again from what's saved only when they ask for the latest. */
export const GraduationOrderSection = startsAfresh(OpenGraduationOrderSection);

function OpenGraduationOrderSection(props: Props) {
  return <OrderForm key={useKeptPage().loads} {...props} />;
}

/** Keeps the order through signing in again; built again for another `base`. */
function KeptOrder({
  box,
  order,
  base,
  onRestore,
}: {
  box: RefObject<HTMLElement | null>;
  order: string[];
  base: string[];
  onRestore: (ids: string[]) => void;
}) {
  useKeptRows(box, {
    label: "Graduation order",
    rows: rowsOf(order),
    saved: rowsOf(base),
    nameOf: () => "",
    onRestore: (rows) => onRestore(rows.map((r) => r.key)),
  });
  return null;
}

function OrderForm({ types, saved }: Props) {
  const [picked, setOrder] = useState(saved.accountTypeIds);
  // What it was picked from. When the saved order changes, it shows that one,
  // unless something is picked and not saved yet.
  const [from, setFrom] = useState(saved.accountTypeIds);
  // The saved order that what's picked is kept against if the session ends:
  // the one it opened with, then this form's own save or one it took on. Not
  // someone else's under what's picked, or a type they added would look like
  // one taken off here.
  const [base, setBase] = useState(saved.accountTypeIds);
  /** What this form last sent, until the page shows what's saved since. */
  const [sent, setSent] = useState<string[] | null>(null);
  /** Someone else saved another order under what's picked. */
  const [behind, setBehind] = useState(false);
  const [saving, setSaving] = useState(false);
  const { keep, showLatest } = useKeptPage();
  const { refuse, clear, why, reload } = useRefusedSave({ className: "mt-4" });

  const byId = new Map(types.map((t) => [t.id, t]));
  // A type deleted from the list above leaves the order too.
  const listed = (ids: string[]) => ids.filter((id) => byId.has(id));
  const order = listed(picked);
  if (!same(from, saved.accountTypeIds)) {
    setFrom(saved.accountTypeIds);
    setSent(null);
    // Their own save, which the list can be changed again before: what's
    // picked now stays.
    if (sent && same(sent, saved.accountTypeIds)) {
      setBehind(false);
      setBase(saved.accountTypeIds);
    } else if (same(picked, from)) {
      setOrder(saved.accountTypeIds);
      setBase(saved.accountTypeIds);
    } else if (!same(listed(from), saved.accountTypeIds)) {
      // Not when it only lost a type that was deleted, or is what they saved.
      setBehind(!same(order, saved.accountTypeIds));
    }
  }
  const leaving = useAskBeforeLeaving({
    changed: !same(order, saved.accountTypeIds),
    saving,
  });
  const rest = types.filter((t) => !order.includes(t.id));

  const box = useRef<HTMLElement>(null);

  function move(from: number, by: 1 | -1) {
    const next = [...order];
    [next[from], next[from + by]] = [next[from + by]!, next[from]!];
    setOrder(next);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setSent(order);
    clear();
    keep();
    try {
      const result = await within15s(
        saveGraduationOrder({ accountTypeIds: order }),
      );
      if (!result.ok) {
        if (refuse(result)) return;
        throw new Error(result.error);
      }
      toast.success("Saved.");
      setBehind(false);
      showLatest();
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save your changes. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-8">
      {leaving.question}
      <KeptOrder
        key={base.join()}
        box={box}
        order={order}
        base={base}
        // An account type kept may be gone.
        onRestore={(ids) => setOrder(listed(ids))}
      />
      <h2 className={TYPE.sectionTitle}>Graduation order</h2>
      <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
        The order Graduate members moves people along, like Potential New Member
        to Active to Alumni.
      </p>
      <KeptNotice
        busy={saving}
        toasts
        reload={reload}
        changed={behind}
        className="mt-4"
      />
      {why}

      <section
        ref={box}
        aria-labelledby="graduation-order-box"
        className="mt-4 overflow-hidden rounded-md border border-border-default"
      >
        <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
          <h3 id="graduation-order-box" className={TYPE.sectionTitle}>
            Graduation order
          </h3>
          <span className="min-w-5.5 rounded-full bg-counter-bg px-[7px] text-center text-xs leading-5 font-medium tabular-nums">
            {order.length}
          </span>
        </div>
        <ol>
          {order.map((id, i) => {
            const name = byId.get(id)?.name ?? "";
            return (
              <li
                key={id}
                className="flex min-h-14 flex-wrap items-center gap-2 border-border-muted px-4 py-2 not-first:border-t lg:min-h-12"
              >
                <span aria-hidden className="text-fg-muted tabular-nums">
                  {i + 1}.
                </span>
                <span
                  className={cn("min-w-20 flex-1 truncate", TYPE.itemTitle)}
                >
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
            <Button className={cn(wrapsLabel, "mt-2")}>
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
