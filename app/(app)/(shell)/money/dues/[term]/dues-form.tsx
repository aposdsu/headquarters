"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { MoneyInput } from "@/components/money-field";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { money, moneyText, readMoney } from "@/lib/money";
import { dayDate } from "@/lib/term-dates";
import { cn, within15s } from "@/lib/utils";
import { FormButtons } from "../../../members/form-buttons";
import { Affected } from "../../../groups/parts";
import { setDues } from "../../actions";
import { Confirm } from "../../dialogs";

// The dues form: the term's due date and an amount per account type, empty
// for a type that pays none. Saving confirms first, because it changes what
// many people owe. Only the types whose amount changed are sent, so an
// officer saving at the same time doesn't have their change undone.

type Type = {
  id: string;
  name: string;
  plural: string;
  members: number;
  cents: number | null;
};

const DUE_ERROR = "Enter a due date.";

export function DuesForm({
  term,
  dueOn: savedDue,
  types,
}: {
  term: { id: string; name: string; slug: string };
  dueOn: string | null;
  types: Type[];
}) {
  const router = useRouter();
  const back = `/money?term=${term.slug}&tab=dues-and-fees`;
  const [dueOn, setDueOn] = useState(savedDue ?? "");
  const [amounts, setAmounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      types.map((t) => [t.id, t.cents === null ? "" : moneyText(t.cents)]),
    ),
  );
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);

  const read = (id: string) => {
    const typed = amounts[id] ?? "";
    return typed.trim() ? readMoney(typed) : null;
  };
  const changed = types.filter((t) => {
    const r = read(t.id);
    return typeof r !== "object" || r === null ? r !== t.cents : true;
  });
  const isNew = savedDue === null || types.every((t) => t.cents === null);

  function check() {
    const found: Record<string, string | undefined> = {
      dueOn: dueOn ? undefined : DUE_ERROR,
    };
    for (const t of types) {
      const r = read(t.id);
      if (r !== null && typeof r === "object") found[t.id] = r.error;
    }
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    setConfirming(true);
  }

  async function save() {
    setSaving(true);
    try {
      const result = await within15s(
        setDues({
          termId: term.id,
          dueOn,
          amounts: changed.map((t) => ({
            accountTypeId: t.id,
            amount: amounts[t.id] ?? "",
          })),
        }),
      );
      if (result.ok) {
        toast.success("Saved.");
        router.push(back);
        return;
      }
      if (result.error !== "invalid-input") throw new Error(result.error);
      setConfirming(false);
      setErrors({
        "": result.fieldErrors[""]?.[0],
        dueOn: result.fieldErrors.dueOn?.[0],
      });
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save the dues. Try again.");
    }
    setSaving(false);
  }

  const listed = (
    isNew ? types.filter((t) => read(t.id) !== null) : changed
  ).map((t) => {
    const r = read(t.id);
    const now = typeof r === "number" ? money(r) : null;
    const who = `${t.members} ${t.plural.toLocaleLowerCase()}`;
    if (!now) return { label: `${who} don't pay dues` };
    return {
      label:
        isNew || t.cents === null
          ? `${who} owe ${now}`
          : `${who} owe ${now}, not ${money(t.cents)}`,
    };
  });

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        check();
      }}
      className="flex flex-col gap-6"
    >
      {errors[""] && <Flash variant="danger">{errors[""]}</Flash>}
      <Field
        id="dues-due"
        label="Due date"
        hint="Members get a notification as it comes due."
        error={errors.dueOn}
      >
        {(props) => (
          <input
            {...props}
            type="date"
            value={dueOn}
            onChange={(e) => setDueOn(e.target.value)}
            className={cn(fieldClass(errors.dueOn), "md:w-[200px]")}
          />
        )}
      </Field>
      <div>
        <p className="font-semibold">Amounts</p>
        <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
          Leave an amount empty for account types that don&apos;t pay dues.
        </p>
        <ul className="mt-2 overflow-hidden rounded-md border border-border-default bg-canvas">
          {types.map((t) => (
            <li
              key={t.id}
              className="flex min-h-14 items-center gap-3 border-border-muted px-4 py-2 not-first:border-t"
            >
              <span className="min-w-0 flex-1">
                <label
                  htmlFor={`dues-${t.id}`}
                  className={cn("block", TYPE.itemTitle)}
                >
                  {t.name}
                </label>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {t.members} {t.members === 1 ? "member" : "members"}
                </span>
                {errors[t.id] && (
                  <FieldError id={`dues-${t.id}-error`}>
                    {errors[t.id]}
                  </FieldError>
                )}
              </span>
              <MoneyInput
                id={`dues-${t.id}`}
                inRow
                placeholder="No dues"
                aria-invalid={errors[t.id] ? true : undefined}
                aria-describedby={
                  errors[t.id] ? `dues-${t.id}-error` : undefined
                }
                value={amounts[t.id] ?? ""}
                onChange={(v) => setAmounts((a) => ({ ...a, [t.id]: v }))}
              />
            </li>
          ))}
        </ul>
      </div>
      <FormButtons
        submit="Save dues"
        busy={saving}
        busyLabel="Saving…"
        onCancel={() => router.push(back)}
      />
      <Confirm
        open={confirming}
        onCancel={() => setConfirming(false)}
        title={isNew ? `Set ${term.name} dues?` : `Change ${term.name} dues?`}
        button={isNew ? "Set dues" : "Change dues"}
        variant="primary"
        busy={saving}
        onConfirm={() => void save()}
        more={listed.length > 0 && <Affected rows={listed} />}
      >
        {isNew
          ? `Members owe these from today, due ${dueOn ? dayDate(dueOn) : ""}.`
          : "Payments already recorded stay. Members whose dues were changed keep their own amount."}
      </Confirm>
    </form>
  );
}
