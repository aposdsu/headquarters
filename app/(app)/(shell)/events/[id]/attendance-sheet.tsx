"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { TimePicker } from "@/components/ui/time-picker";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import { sendAttendance } from "../actions";

// "Submit attendance": a short summary of what the member did, or the times
// they arrived and left. Opened again after sending, it's filled in with what
// they sent.

/** What the member has sent; times are "HH:mm". */
export type Sent = {
  summary: string | null;
  arrived: string | null;
  left: string | null;
};

type Refusal = Record<string, string[] | undefined>;

const TIME_TYPO = "Enter a time like 2:30 PM.";

const toMinutes = (time: string | null) =>
  time === null ? null : Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const toClock = (minutes: number | null) =>
  minutes === null
    ? undefined
    : `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export function AttendanceSheet({
  id,
  sent,
  defaults,
  onClose,
}: {
  id: string;
  sent: Sent | null;
  /** The event's own start and end, where the times begin; null on an all-day event. */
  defaults: { arrived: string | null; left: string | null };
  onClose: () => void;
}) {
  const [kind, setKind] = useState<"summary" | "times">(
    sent?.arrived ? "times" : "summary",
  );
  const [before] = useState({
    summary: sent?.summary ?? "",
    arrived: toMinutes(sent?.arrived ?? defaults.arrived),
    left: toMinutes(sent?.left ?? defaults.left),
  });
  const [arrived, setArrived] = useState(before.arrived);
  const [left, setLeft] = useState(before.left);
  const [summary, setSummary] = useState(before.summary);
  const [typos, setTypos] = useState({ arrived: false, left: false });
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal>({});
  // A closed event takes nothing more, so the button stays off.
  const closed = refusal.closed !== undefined;
  const general = refusal.closed?.[0] ?? refusal[""]?.[0];

  const submit = async () => {
    if (busy || closed) return;
    if (kind === "times" && (typos.arrived || typos.left)) return;
    setBusy(true);
    setRefusal({});
    let result: Awaited<ReturnType<typeof sendAttendance>> | null = null;
    try {
      result = await within15s(
        sendAttendance(
          kind === "summary"
            ? { id, summary }
            : { id, arrived: toClock(arrived), left: toClock(left) },
        ),
      );
    } catch {
      // A dropped or slow request: sending again is safe.
    }
    setBusy(false);
    if (result?.ok) {
      toast.success("Attendance sent.");
      onClose();
    } else if (result?.error === "invalid-input" && result.fieldErrors) {
      setRefusal(result.fieldErrors);
    } else {
      // Placeholder copy, not yet worded by the designer.
      toast.error(
        "Couldn't send your attendance. Check your connection and try again.",
      );
    }
  };

  const time = (
    field: "arrived" | "left",
    label: string,
    value: number | null,
    onChange: (minutes: number) => void,
  ) => {
    const error = typos[field] ? TIME_TYPO : refusal[field]?.[0];
    return (
      <div className="min-w-28 flex-1">
        <label htmlFor={`attendance-${field}`} className="block font-semibold">
          {label}
        </label>
        <TimePicker
          id={`attendance-${field}`}
          label={label}
          value={value}
          onChange={onChange}
          onTypo={(bad) => setTypos((t) => ({ ...t, [field]: bad }))}
          error={Boolean(error)}
          className="mt-2"
        />
        {error && (
          <FieldError id={`attendance-${field}-error`}>{error}</FieldError>
        )}
      </div>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title="Submit attendance"
        // Switching between Summary and Times isn't something to lose.
        changed={
          summary !== before.summary ||
          arrived !== before.arrived ||
          left !== before.left ||
          typos.arrived ||
          typos.left
        }
        description={
          <span className={cn("text-fg-muted", TYPE.small)}>
            {
              "The closer approves it when they close the event. It doesn't give credit by itself."
            }
          </span>
        }
        footer={
          <>
            <DialogClose asChild>
              <Button>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              busy={busy}
              disabled={closed}
              onClick={submit}
            >
              {busy ? "Sending…" : sent ? "Save changes" : "Submit attendance"}
            </Button>
          </>
        }
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {general && <Flash variant="danger">{general}</Flash>}
          <SegmentedControl
            // Placeholder copy, not yet worded by the designer.
            label="Summary or times"
            value={kind}
            onChange={(v) => {
              setKind(v);
              setRefusal((r) => (r.closed ? r : {}));
            }}
            options={[
              { value: "summary", label: "Summary" },
              { value: "times", label: "Times" },
            ]}
          />
          {kind === "summary" ? (
            <Field
              id="attendance-summary"
              label="What you did"
              error={refusal.summary?.[0]}
            >
              {(props) => (
                <textarea
                  {...props}
                  value={summary}
                  maxLength={500}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="For example, came at 10 and sorted cans until noon."
                  className={cn(
                    fieldClass(refusal.summary ? "error" : undefined),
                    "field-sizing-content h-auto max-h-[calc(12lh+18px)] min-h-[calc(3lh+18px)] py-2",
                  )}
                />
              )}
            </Field>
          ) : (
            // Room for the list of times, which opens under its field.
            <div className="flex min-h-72 flex-wrap content-start items-start gap-3">
              {time("arrived", "Arrived", arrived, setArrived)}
              {time("left", "Left", left, setLeft)}
            </div>
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
