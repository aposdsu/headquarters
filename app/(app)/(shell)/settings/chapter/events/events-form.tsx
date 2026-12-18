"use client";

import { useState } from "react";
import { toast } from "sonner";
import { DurationField } from "@/components/duration-field";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { FieldError } from "@/components/ui/field";
import { QUARTER_HOURS, TimePicker } from "@/components/ui/time-picker";
import { TYPE } from "@/components/ui/type";
import { durationInWords, parseDuration } from "@/lib/duration";
import { cn, within15s } from "@/lib/utils";
import { clockOf } from "@/lib/waking-hours";
import { saveEvents } from "../../actions";

// Settings › Chapter › Events. Checkboxes, not switches: they save with the
// form's "Save changes". The hold and waking hours show only while members
// can choose Ask me first; hidden, they keep what they hold.

type Fields = {
  askFirst: boolean;
  /** The hold as typed, such as "3h" or "1h 30m". */
  hold: string;
  /** Waking hours, in minutes after midnight. */
  start: number;
  end: number;
};
type Errors = { hold?: string; waking?: string };

const HOLD_ERROR = "Enter a hold from 1 to 48 hours.";
const HOLD_TYPO = "Enter a length of time, like 1:30 or 1h 30m.";
const WAKING_ERROR = "Enter an end time after the start time.";
const TIME_TYPO = "Enter a time like 2:30 PM.";

function check(fields: Fields, typos: boolean): Errors {
  if (!fields.askFirst) return {};
  const errors: Errors = {};
  const typed = fields.hold.trim();
  const minutes = typed ? parseDuration(typed) : null;
  if (typed && minutes === null) errors.hold = HOLD_TYPO;
  else if (minutes === null || minutes < 60 || minutes > 48 * 60) {
    errors.hold = HOLD_ERROR;
  }
  if (typos) errors.waking = TIME_TYPO;
  else if (fields.end <= fields.start) errors.waking = WAKING_ERROR;
  return errors;
}

// Picked or typed, a waking hour is a quarter-hour, as holds run in
// quarter-hour slots.
const quarter = (minutes: number) => (Math.round(minutes / 15) * 15) % 1440;

export function EventsForm({ saved }: { saved: Fields }) {
  const [fields, setFields] = useState(saved);
  const [kept, setKept] = useState(saved);
  const [errors, setErrors] = useState<Errors>({});
  const [typos, setTypos] = useState({ start: false, end: false });
  const [saving, setSaving] = useState(false);
  const set = (change: Partial<Fields>) => setFields({ ...fields, ...change });

  const holdMinutes = parseDuration(fields.hold) ?? parseDuration(kept.hold);
  const holdWords = holdMinutes === null ? "" : durationInWords(holdMinutes);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = check(fields, typos.start || typos.end);
    setErrors(found);
    if (found.hold || found.waking) return;
    setSaving(true);
    try {
      const result = await within15s(
        saveEvents(
          fields.askFirst
            ? {
                askFirst: true,
                holdHours: parseDuration(fields.hold)! / 60,
                waking: {
                  start: clockOf(fields.start),
                  end: clockOf(fields.end),
                },
              }
            : { askFirst: false },
        ),
      );
      if (!result.ok && result.error === "invalid-input") {
        setErrors({
          hold: result.fieldErrors.holdHours?.[0],
          waking: result.fieldErrors.waking?.[0],
        });
        return;
      }
      if (!result.ok) throw new Error(result.error);
      setKept(fields);
      toast.success("Saved.");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save your changes. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const buttons = (bar: boolean) => (
    <>
      <Button
        type="submit"
        variant="primary"
        size={bar ? "bar" : "control"}
        busy={saving}
        className={bar ? "flex-1 md:flex-none" : undefined}
      >
        {saving ? "Saving…" : "Save changes"}
      </Button>
      <Button
        variant={bar ? "invisible" : "default"}
        size={bar ? "bar" : "control"}
        onClick={() => {
          setFields(kept);
          setErrors({});
        }}
        disabled={saving}
      >
        Cancel
      </Button>
    </>
  );

  return (
    <form onSubmit={submit} noValidate className="pb-[69px] lg:pb-0">
      <section>
        <h2 className={TYPE.sectionTitle}>Waiting lists</h2>
        <CheckboxRow
          className="mt-2"
          checked={fields.askFirst}
          onCheckedChange={(on) => set({ askFirst: on })}
          detail={`Off: when a spot opens, the next person waiting gets it at once and is told. On: each member joining chooses, and a spot is held for anyone who chose Ask me first, for the time set below. In the last ${holdWords} before sign-ups close, everyone is moved in at once.`}
        >
          Members can choose &ldquo;Ask me first&rdquo;
        </CheckboxRow>
        {fields.askFirst && (
          <div className="mt-4 flex flex-col gap-4 pl-7">
            <DurationField
              id="hold"
              label="Hold a spot for"
              hint="How long someone who chose Ask me first has to accept a spot, from 1 to 48 hours. Only waking hours count."
              value={fields.hold}
              onChange={(hold) => set({ hold })}
              error={errors.hold}
              className="w-[120px]"
            />
            <fieldset aria-describedby="waking-hint">
              <legend className="font-semibold">Waking hours</legend>
              <p
                id="waking-hint"
                className={cn("mt-1 text-fg-muted", TYPE.small)}
              >
                HQ offers held spots and counts their time only between these
                hours, in the chapter&rsquo;s time zone, so nobody is woken up
                to answer.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <TimePicker
                  label="Waking hours start"
                  value={fields.start}
                  onChange={(m) => set({ start: quarter(m) })}
                  onTypo={(bad) => setTypos((t) => ({ ...t, start: bad }))}
                  options={QUARTER_HOURS}
                  error={typos.start}
                  className="w-[128px] shrink-0"
                />
                <span className="flex items-center gap-2">
                  to
                  <TimePicker
                    label="Waking hours end"
                    value={fields.end}
                    onChange={(m) => set({ end: quarter(m) })}
                    onTypo={(bad) => setTypos((t) => ({ ...t, end: bad }))}
                    options={QUARTER_HOURS}
                    error={typos.end || errors.waking === WAKING_ERROR}
                    className="w-[128px] shrink-0"
                  />
                </span>
              </div>
              {errors.waking && (
                <FieldError id="waking-error">{errors.waking}</FieldError>
              )}
            </fieldset>
          </div>
        )}
      </section>
      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(48px+env(safe-area-inset-bottom))] z-20 flex min-h-[69px] items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[480px]:bottom-[calc(56px+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
      >
        {buttons(true)}
      </div>
    </form>
  );
}
