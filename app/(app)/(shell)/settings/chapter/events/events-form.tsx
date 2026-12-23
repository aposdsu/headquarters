"use client";

import { CircleAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { DurationField } from "@/components/duration-field";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field";
import { RadioGroup } from "@/components/ui/radio-group";
import { QUARTER_HOURS, TimePicker } from "@/components/ui/time-picker";
import { TYPE } from "@/components/ui/type";
import { parseDuration } from "@/lib/duration";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { useRefusedSave } from "@/components/refused-save";
import { useRefusedField } from "@/components/use-refused-field";
import { cn, within15s } from "@/lib/utils";
import { clockOf } from "@/lib/waking-hours";
import { Affected } from "../../../groups/parts";
import { saveEvents } from "../../actions";

// Settings › Chapter › Events. Checkboxes, not switches: they save with the
// form's "Save changes". The hold and waking hours show only while members
// can choose Ask me first; hidden, they keep what they hold. Making closing
// need a second approval changes what members wait for, so turning it on
// asks first, and so does turning it off while closes are still waiting.
// Turning chair credit off while upcoming events have some chosen asks first
// too, naming them.

type Fields = {
  chairsCanEditEvents: boolean;
  cancelAfterStart: boolean;
  askFirst: boolean;
  /** The hold as typed, such as "3h" or "1h 30m". */
  hold: string;
  /** Waking hours, in minutes after midnight. */
  start: number;
  end: number;
  closeNeedsApproval: boolean;
  chairCredit: boolean;
  closeTaskTo: "organiser-and-chairs" | "everyone-who-can-close";
};
/** A question asked before saving; several are asked one after another. */
type Ask = "on" | "off" | "chair-off";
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

/** The waiting list's settings as they're sent. */
const waitlistOf = (f: Fields) => ({
  askFirst: f.askFirst,
  // Hidden while members can't choose Ask me first, so left as they are.
  ...(f.askFirst && {
    holdHours: parseDuration(f.hold)! / 60,
    waking: { start: clockOf(f.start), end: clockOf(f.end) },
  }),
});
const rulesOf = (f: Fields) => ({
  chairsCanEditEvents: f.chairsCanEditEvents,
  cancelAfterStart: f.cancelAfterStart,
  closeNeedsApproval: f.closeNeedsApproval,
  chairCredit: f.chairCredit,
  closeTaskTo: f.closeTaskTo,
});

/**
 * The settings that differ from what the page showed, and what it showed for
 * them, or null when none does.
 */
function changedOnly(of: (f: Fields) => object, fields: Fields, kept: Fields) {
  const before = of({ ...kept, askFirst: true }) as Record<string, unknown>;
  before.askFirst &&= kept.askFirst;
  const now = Object.entries(of(fields)).filter(
    ([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key]),
  );
  return now.length
    ? {
        now: Object.fromEntries(now),
        before: Object.fromEntries(now.map(([key]) => [key, before[key]])),
      }
    : null;
}

// Picked or typed, a waking hour is a quarter-hour, as holds run in
// quarter-hour slots.
const quarter = (minutes: number) => (Math.round(minutes / 15) * 15) % 1440;

export const EventsForm = startsAfresh(OpenEventsForm);

function OpenEventsForm({
  saved,
  waitingList,
  waiting,
  withChairCredit,
}: {
  saved: Fields;
  /** The waiting list's switch is on, so its section shows and is saved. */
  waitingList: boolean;
  /** Closed events still waiting for their second approval. */
  waiting: number;
  /** Upcoming events with chair credit chosen: "Title · Sat, Mar 20". */
  withChairCredit: { id: string; label: string }[];
}) {
  const [fields, setFields] = useState(saved);
  const [kept, setKept] = useState(saved);
  const [errors, setErrors] = useState<Errors>({});
  const [typos, setTypos] = useState({ start: false, end: false });
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: fields,
    showsSaved: true,
    saving,
  });
  const { keep, showLatest } = useKeptPage();
  const { refuse, clear, why } = useRefusedSave();
  const [asks, setAsks] = useState<Ask[]>([]);
  const asking = asks[0] ?? null;
  const focusWrong = useRefusedField();
  const set = (change: Partial<Fields>) => setFields({ ...fields, ...change });

  /** Shows what's wrong, and moves the focus to the first of it. */
  function show(found: Errors) {
    setErrors(found);
    focusWrong(
      ...(found.hold ? ["hold"] : []),
      ...(found.waking ? [typos.start ? "waking-start" : "waking-end"] : []),
    );
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    clear();
    keep();
    try {
      const waits = waitingList ? changedOnly(waitlistOf, fields, kept) : null;
      const rules = changedOnly(rulesOf, fields, kept);
      const result = await within15s(
        saveEvents({
          ...(waits && { waitlist: { ...waits.now, loaded: waits.before } }),
          ...rules?.now,
        }),
      );
      if (!result.ok && refuse(result)) return;
      if (!result.ok && result.error === "invalid-input") {
        show({
          hold: result.fieldErrors.holdHours?.[0],
          waking: result.fieldErrors.waking?.[0],
        });
        return;
      }
      if (!result.ok) throw new Error(result.error);
      setKept(fields);
      leaving.saved();
      showLatest();
      toast.success("Saved.");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save your changes. Try again.");
    } finally {
      setSaving(false);
      setAsks([]);
    }
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = waitingList ? check(fields, typos.start || typos.end) : {};
    show(found);
    if (found.hold || found.waking) return;
    const turning = fields.closeNeedsApproval !== kept.closeNeedsApproval;
    const asking: Ask[] = [];
    if (kept.chairCredit && !fields.chairCredit && withChairCredit.length) {
      asking.push("chair-off");
    }
    if (turning && fields.closeNeedsApproval) asking.push("on");
    else if (turning && waiting > 0) asking.push("off");
    if (asking.length) setAsks(asking);
    else void save();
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
          clear();
          showLatest();
        }}
        disabled={saving}
      >
        Cancel
      </Button>
    </>
  );

  return (
    <form onSubmit={submit} noValidate className="pb-17.25 lg:pb-0">
      {leaving.question}
      <KeptNotice busy={saving} />
      {why}
      {/* Sections sit 32px apart, as in every settings form. */}
      <div className="flex flex-col gap-8">
        <section>
          <h2 className={TYPE.sectionTitle}>Editing and cancelling</h2>
          <div className="mt-2 flex flex-col gap-2">
            <CheckboxRow
              checked={fields.chairsCanEditEvents}
              onCheckedChange={(on) => set({ chairsCanEditEvents: on })}
              detail="The organiser and chairs of an event can change it, cancel it and delete it, even without edit access to its calendar. Off: only the calendar's editors can."
            >
              Chairs can edit their events
            </CheckboxRow>
            <CheckboxRow
              checked={fields.cancelAfterStart}
              onCheckedChange={(on) => set({ cancelAfterStart: on })}
              detail={
                <>
                  Off: an event can be cancelled only before it starts.
                  {fields.cancelAfterStart && (
                    <span className="mt-1 flex gap-2 text-attention-fg">
                      <CircleAlert
                        aria-hidden
                        className="mt-px size-4 shrink-0"
                      />
                      Cancelling an event that has started takes back every
                      credit it gave, from closing, chairs and linked events.
                    </span>
                  )}
                </>
              }
            >
              Events can be cancelled after they start
            </CheckboxRow>
          </div>
        </section>
        <section>
          <h2 className={TYPE.sectionTitle}>Credit</h2>
          <CheckboxRow
            className="mt-2"
            checked={fields.chairCredit}
            onCheckedChange={(on) => set({ chairCredit: on })}
            detail="On the event form, the organiser can give chosen chairs extra credit, for a requirement and amount they pick. It's given when the event closes, never on its own."
          >
            Extra credit for chairs
          </CheckboxRow>
        </section>
        {waitingList && (
          <section>
            <h2 className={TYPE.sectionTitle}>Waiting lists</h2>
            <CheckboxRow
              className="mt-2"
              checked={fields.askFirst}
              onCheckedChange={(on) => set({ askFirst: on })}
              detail="Off: when a spot opens, the next person waiting gets it at once and is told. On: each member joining chooses, and a spot is held for anyone who chose Ask me first, for as long as you set. In the last 3 hours before sign-ups lock, everyone is moved in at once."
            >
              Members can choose &ldquo;Ask me first&rdquo;
            </CheckboxRow>
            {fields.askFirst && (
              <div className="mt-4 flex flex-col gap-4 pl-6">
                <DurationField
                  id="hold"
                  label="Hold a spot for"
                  hint="How long someone who chose Ask me first has to accept a spot, from 1 to 48 hours. Only waking hours count."
                  value={fields.hold}
                  onChange={(hold) => set({ hold })}
                  error={errors.hold}
                  className="w-30"
                />
                <fieldset aria-describedby="waking-hint">
                  <legend className="font-semibold">Waking hours</legend>
                  <p
                    id="waking-hint"
                    className={cn("mt-1 text-fg-muted", TYPE.small)}
                  >
                    HQ offers held spots and counts their time only between
                    these hours, in the chapter&rsquo;s time zone, so nobody is
                    woken up to answer.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <TimePicker
                      id="waking-start"
                      describedBy={
                        errors.waking && typos.start
                          ? "waking-error"
                          : undefined
                      }
                      label="Waking hours start"
                      value={fields.start}
                      onChange={(m) => set({ start: quarter(m) })}
                      onTypo={(bad) => setTypos((t) => ({ ...t, start: bad }))}
                      options={QUARTER_HOURS}
                      error={typos.start}
                      className="w-32 shrink-0"
                    />
                    <span className="flex items-center gap-2">
                      to
                      <TimePicker
                        id="waking-end"
                        describedBy={
                          errors.waking && !typos.start
                            ? "waking-error"
                            : undefined
                        }
                        label="Waking hours end"
                        value={fields.end}
                        onChange={(m) => set({ end: quarter(m) })}
                        onTypo={(bad) => setTypos((t) => ({ ...t, end: bad }))}
                        options={QUARTER_HOURS}
                        error={typos.end || errors.waking === WAKING_ERROR}
                        className="w-32 shrink-0"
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
        )}
        <section>
          <h2 className={TYPE.sectionTitle}>Closing events</h2>
          <div className="mt-2">
            <RadioGroup
              label="Who gets the Close task"
              value={fields.closeTaskTo}
              onChange={(closeTaskTo) => set({ closeTaskTo })}
              options={[
                {
                  value: "organiser-and-chairs",
                  label: "The event's organiser and chairs",
                  hint: "Others who can close events still can, from the Closing queue.",
                },
                {
                  value: "everyone-who-can-close",
                  label: "Everyone who can close the event",
                  hint: "Each of them gets the task, and it's done for everyone once one of them closes the event.",
                },
              ]}
            />
          </div>
          <CheckboxRow
            className="mt-4"
            checked={fields.closeNeedsApproval}
            onCheckedChange={(on) => set({ closeNeedsApproval: on })}
            detail="After someone closes an event, the organiser or anyone else who can close events approves it. Members' hours and credit count from the approval. Whoever closed it can't approve it."
          >
            Closing needs a second approval
          </CheckboxRow>
        </section>
      </div>
      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
      >
        {buttons(true)}
      </div>
      <Dialog
        open={asking !== null}
        onOpenChange={(open) => !open && setAsks([])}
      >
        <DialogContent
          title={
            asking === "chair-off"
              ? "Turn off extra credit for chairs?"
              : asking === "off"
                ? "Stop needing a second approval?"
                : "Make closing need a second approval?"
          }
          description={
            asking === "chair-off"
              ? `${withChairCredit.length} upcoming ${withChairCredit.length === 1 ? "event has" : "events have"} chair credit chosen. They won't give it when they close. Credit already given stays.`
              : asking === "off"
                ? `${waiting} closed ${waiting === 1 ? "event is" : "events are"} still waiting. They still need an approval; events closed from now on count at once.`
                : "From now on, members get their hours and credit only once someone approves the close. Events already closed keep theirs."
          }
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={saving}
                onClick={() =>
                  asks.length > 1 ? setAsks(asks.slice(1)) : void save()
                }
              >
                {asking === "on" ? "Turn on approval" : "Save changes"}
              </Button>
            </>
          }
        >
          {asking === "chair-off" && (
            <Affected
              rows={withChairCredit.map((e) => ({ key: e.id, label: e.label }))}
            />
          )}
        </DialogContent>
      </Dialog>
    </form>
  );
}
