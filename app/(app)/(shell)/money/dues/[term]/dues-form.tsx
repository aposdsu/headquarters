"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { MoneyInput } from "@/components/money-field";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { money, moneyText, readMoney } from "@/lib/money";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { resolveTargets } from "@/lib/targets";
import { dayDate } from "@/lib/term-dates";
import { cn, within15s } from "@/lib/utils";
import { useOnLeave } from "@/lib/use-on-leave";
import { FormButtons } from "../../../members/form-buttons";
import { Affected } from "../../../groups/parts";
import { setDues } from "../../actions";
import { Confirm } from "../../dialogs";

// The dues form: the term's due date and an amount per account type. An empty
// field takes the amount of the type it builds on, shown as its placeholder.
// Saving confirms first, because it changes what many people owe. Only the
// types whose own amount changed are sent, so an officer saving at the same
// time doesn't have their change undone.

type Type = {
  id: string;
  name: string;
  plural: string;
  members: number;
  /** What's set on the type itself. */
  cents: number | null;
  buildsOnId: string | null;
};

const DUE_ERROR = "Enter a due date.";

export const DuesForm = startsAfresh(OpenDuesForm);

function OpenDuesForm({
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
  const leaving = useAskBeforeLeaving({
    typed: [dueOn, amounts],
    showsSaved: true,
    saving,
  });
  // Saved and gone back to, it's ready to be saved again.
  useOnLeave(() => {
    setSaving(false);
    setConfirming(false);
  });
  const focusRefused = useRefusedField();

  const read = (id: string) => {
    const typed = amounts[id] ?? "";
    return typed.trim() ? readMoney(typed, { allowZero: true }) : null;
  };
  const changed = types.filter((t) => {
    const r = read(t.id);
    return typeof r !== "object" || r === null ? r !== t.cents : true;
  });
  const isNew = savedDue === null || types.every((t) => t.cents === null);

  // What each type pays, as saved and as typed.
  const resolve = (own: (t: Type) => unknown) => {
    const set = new Map<string, number>();
    for (const t of types) {
      const cents = own(t);
      if (typeof cents === "number") set.set(t.id, cents);
    }
    return new Map(resolveTargets(types, set).map((r) => [r.accountTypeId, r]));
  };
  const before = resolve((t) => t.cents);
  const after = resolve((t) => read(t.id));
  const byId = new Map(types.map((t) => [t.id, t]));

  function check() {
    const found: Record<string, string | undefined> = {
      dueOn: dueOn ? undefined : DUE_ERROR,
    };
    for (const t of types) {
      const r = read(t.id);
      if (r !== null && typeof r === "object") found[t.id] = r.error;
    }
    setErrors(found);
    const wrong = Object.keys(found).filter((k) => found[k]);
    if (wrong.length) {
      return focusField(
        ...wrong.map((k) => (k === "dueOn" ? "dues-due" : `dues-${k}`)),
      );
    }
    // Everything this changes is for types nobody is in: nothing to confirm.
    if (affected.length && !listed.length) void save();
    else setConfirming(true);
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
        leaving.saved();
        router.push(back);
        return;
      }
      if (result.error !== "invalid-input") throw new Error(result.error);
      setConfirming(false);
      setErrors({
        "": result.fieldErrors[""]?.[0],
        dueOn: result.fieldErrors.dueOn?.[0],
      });
      focusRefused(result.fieldErrors.dueOn ? "dues-due" : "dues-refused");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save the dues. Try again.");
    }
    setSaving(false);
  }

  // Every type whose dues this sets or changes, those that follow another
  // type included. A type with no dues isn't one.
  const affected = types.flatMap((t) => {
    const was = isNew ? null : (before.get(t.id)?.amount ?? null);
    const { amount: cents = null, fromAccountTypeId } = after.get(t.id) ?? {};
    if (cents === null || cents === was) return [];
    const who = `${t.members} ${t.plural.toLocaleLowerCase()}`;
    let label = `${who} owe ${money(cents)}`;
    if (was !== null) label += `, not ${money(was)}`;
    const from = byId.get(fromAccountTypeId ?? "");
    if (from) label += `, as ${from.plural}`;
    if (was === null && cents === 0) label += ", so they're paid in full";
    return [{ label, members: t.members }];
  });
  // What the confirmation lists: a type nobody is in owes nothing.
  const listed = affected.filter((a) => a.members > 0);

  const rows = types.map((t) => {
    const base = byId.get(t.buildsOnId ?? "");
    const inherited = base ? (after.get(base.id)?.amount ?? null) : null;
    const typed = read(t.id);
    const reading =
      typed === null
        ? base && `Same as ${base.name}`
        : typed === 0
          ? "Dues of $0"
          : null;
    return { t, base, inherited, typed, reading };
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
      {leaving.question}
      {errors[""] && (
        <Flash id="dues-refused" tabIndex={-1} variant="danger">
          {errors[""]}
        </Flash>
      )}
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
            className={cn(fieldClass(errors.dueOn), "md:w-50")}
          />
        )}
      </Field>
      <div>
        <p className="font-semibold">Amounts</p>
        <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
          Leave one empty to use the account type it builds on. A type that
          builds on nothing and has no amount doesn&apos;t pay dues. Enter 0.00
          for dues of $0.
        </p>
        <ul className="mt-2 grid grid-cols-[minmax(0,1fr)_minmax(120px,max-content)] overflow-hidden rounded-md border border-border-default bg-canvas">
          {rows.map(({ t, base, inherited, typed, reading }) => (
            <li
              key={t.id}
              className="col-span-2 grid min-h-14 grid-cols-subgrid items-center gap-x-3 border-border-muted px-4 py-2 not-first:border-t"
            >
              <span className="min-w-0">
                <label
                  htmlFor={`dues-${t.id}`}
                  className={cn("block", TYPE.itemTitle)}
                >
                  {t.name}
                </label>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {t.members} {t.members === 1 ? "member" : "members"}
                  {base && ` · Builds on ${base.name}`}
                  {inherited !== null &&
                    typeof typed === "number" &&
                    typed !== inherited &&
                    ` · overrides its ${money(inherited)}`}
                </span>
                {errors[t.id] && (
                  <FieldError id={`dues-${t.id}-error`}>
                    {errors[t.id]}
                  </FieldError>
                )}
              </span>
              <span className="flex flex-col gap-1">
                <MoneyInput
                  id={`dues-${t.id}`}
                  inRow
                  placeholder={
                    inherited === null ? "No dues" : money(inherited)
                  }
                  aria-invalid={errors[t.id] ? true : undefined}
                  aria-describedby={
                    [
                      reading && `dues-${t.id}-reading`,
                      errors[t.id] && `dues-${t.id}-error`,
                    ]
                      .filter(Boolean)
                      .join(" ") || undefined
                  }
                  value={amounts[t.id] ?? ""}
                  onChange={(v) => setAmounts((a) => ({ ...a, [t.id]: v }))}
                />
                {reading && (
                  <span
                    id={`dues-${t.id}-reading`}
                    className={cn(
                      "whitespace-nowrap text-fg-muted",
                      TYPE.small,
                    )}
                  >
                    {reading}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <FormButtons
        submit="Save dues"
        busy={saving}
        busyLabel="Saving…"
        onCancel={() => leaving.go(back)}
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
