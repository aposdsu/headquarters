"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { MoneyInput } from "@/components/money-field";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { money, moneyText, readMoney } from "@/lib/money";
import { useRefusedField } from "@/components/use-refused-field";
import { addDays, dayDate } from "@/lib/term-dates";
import { cn, within15s } from "@/lib/utils";
import { Affected } from "../../groups/parts";
import { FormButtons } from "../../members/form-buttons";
import { setLateFees } from "../actions";
import { Confirm } from "../dialogs";

// The late fee settings: a checkbox (not a switch, because it saves with the
// amount), then the amount and grace period. Turning them on asks first,
// since it changes what members owe; turning them off doesn't.

// Placeholder copy, not yet worded by the designer.
const GRACE_ERROR = "Enter a number of days from 0 to 365, like 7.";

export const LateFeesForm = startsAfresh(OpenLateFeesForm);

function OpenLateFeesForm({
  saved,
  dues,
  today,
  back,
}: {
  saved: { enabled: boolean; cents: number | null; graceDays: number };
  /** This term's dues: their name, due date, how many owe them, and whether late fees already cover them. */
  dues: {
    name: string;
    dueOn: string;
    owing: number;
    covered: boolean | null;
  } | null;
  today: string;
  back: string;
}) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(saved.enabled);
  const [amount, setAmount] = useState(
    saved.cents === null ? "" : moneyText(saved.cents),
  );
  const [grace, setGrace] = useState(String(saved.graceDays));
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: [enabled, amount, grace],
    showsSaved: true,
    saving,
  });
  const focusWrong = useRefusedField();

  const cents = readMoney(amount);
  const days = /^\d+$/.test(grace.trim()) ? Number(grace.trim()) : null;
  const graceOk = days !== null && days <= 365;
  const feeOn = dues && graceOk ? addDays(dues.dueOn, days + 1) : null;
  // Turning them on now: this term's dues are covered only while their grace
  // period hasn't ended. Already on: whatever was decided when they were.
  const ended =
    dues &&
    graceOk &&
    (dues.covered === null ? addDays(dues.dueOn, days) < today : !dues.covered);

  /** Shows what's wrong, and moves the focus to the first of it. */
  function show(found: { amount?: string; graceDays?: string }) {
    setErrors(found);
    focusWrong(
      ...(found.amount ? ["late-fee-amount"] : []),
      ...(found.graceDays ? ["late-fee-grace"] : []),
    );
  }

  function check(): boolean {
    if (!enabled) return true;
    const found = {
      amount: typeof cents === "object" ? cents.error : undefined,
      graceDays: graceOk ? undefined : GRACE_ERROR,
    };
    show(found);
    return !found.amount && !found.graceDays;
  }

  async function save() {
    setSaving(true);
    try {
      const result = await within15s(
        setLateFees(
          enabled
            ? { enabled, amount, graceDays: days ?? -1 }
            : { enabled: false },
        ),
      );
      if (result.ok) {
        toast.success(
          enabled || !saved.enabled
            ? "Saved."
            : "Saved. Late fees already added stay.",
        );
        leaving.saved();
        setConfirming(false);
        setSaving(false);
        router.refresh();
        return;
      }
      if (result.error !== "invalid-input") throw new Error(result.error);
      setConfirming(false);
      show({
        amount: result.fieldErrors.amount?.[0],
        graceDays: result.fieldErrors.graceDays?.[0],
      });
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save the late fees. Try again.");
    }
    setSaving(false);
  }

  function submit() {
    if (saving || !check()) return;
    if (enabled && !saved.enabled) setConfirming(true);
    else void save();
  }

  const fee = typeof cents === "number" ? money(cents) : null;

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="flex flex-col gap-6"
    >
      {leaving.question}
      <CheckboxRow
        checked={enabled}
        onCheckedChange={setEnabled}
        detail="Off to start. Each member gets at most one late fee for each term's dues."
      >
        Add a late fee automatically
      </CheckboxRow>
      {enabled && (
        <>
          <Field id="late-fee-amount" label="Amount" error={errors.amount}>
            {(props) => (
              <MoneyInput {...props} value={amount} onChange={setAmount} />
            )}
          </Field>
          <Field
            id="late-fee-grace"
            label="Grace period"
            hint="HQ adds the fee the day after the grace period ends."
            error={errors.graceDays}
          >
            {(props) => (
              <span className="flex items-center gap-2">
                <input
                  {...props}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={365}
                  value={grace}
                  onChange={(e) => setGrace(e.target.value)}
                  className={cn(
                    fieldClass(errors.graceDays),
                    "w-[72px] tabular-nums",
                  )}
                />
                <span>days</span>
              </span>
            )}
          </Field>
          {dues &&
            (ended ? (
              <Flash variant="attention">
                {dues.name} dues&apos; grace period has ended, so they
                won&apos;t get late fees. Late fees start with the next dues.
              </Flash>
            ) : (
              feeOn &&
              fee && (
                <p className={cn("text-fg-muted tabular-nums", TYPE.small)}>
                  {dues.name} dues are due {dayDate(dues.dueOn)}. Anyone who
                  still owes them on {dayDate(feeOn)} gets a {fee} late fee.
                </p>
              )
            ))}
        </>
      )}
      <FormButtons
        submit="Save changes"
        busy={saving && !confirming}
        busyLabel="Saving…"
        onCancel={() => leaving.go(back)}
      />
      <Confirm
        open={confirming}
        onCancel={() => setConfirming(false)}
        title="Turn on late fees?"
        button="Turn on late fees"
        variant="primary"
        busy={saving}
        onConfirm={() => void save()}
        more={
          dues &&
          !ended && (
            <Affected
              rows={[
                {
                  label: `${dues.owing} ${dues.owing === 1 ? "member owes" : "members owe"} ${dues.name} dues now`,
                },
              ]}
            />
          )
        }
      >
        {dues && !ended && feeOn
          ? `From ${dayDate(feeOn)}, anyone who still owes ${dues.name} dues gets a ${fee} late fee.`
          : // Placeholder copy, not yet worded by the designer.
            `From the next dues on, anyone who still owes them after the grace period gets a ${fee} late fee.`}
      </Confirm>
    </form>
  );
}
