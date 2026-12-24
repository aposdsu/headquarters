"use client";

import { CircleAlert, Mail, X } from "lucide-react";
import Link from "next/link";
import { useId, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useKeptControl } from "@/components/signed-out/use-kept-control";
import { MemberAvatar, SquareAvatar } from "@/components/ui/avatar";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { TYPE } from "@/components/ui/type";
import { guestInitials, isEmailAddress, splitAddresses } from "@/lib/guests";
import { isSignedOut } from "@/lib/signed-out";
import { cn, within15s } from "@/lib/utils";
import { addGuestToEvent } from "./guest-actions";

// The Add guests dialog: guests by email (Google invites each one) or by
// name only, collected in one list and added together.

type Side = "email" | "name";
type Chosen = {
  key: string;
  kind: Side;
  value: string;
  problem: string | null;
};

// Placeholder copy, not yet worded by the designer.
const NOT_EMAIL = "Not an email address.";
const FAILED = "Couldn't add the guests. Try again.";
const FULL = "The event is full. Raise the attendance limit to add guests.";

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

type Listed = { side: Side; text: string; chosen: Chosen[] };

/**
 * Lets the list come back after signing in again. It's inside the dialog
 * because the dialog's content isn't on the page yet when the dialog itself
 * first renders. Each guest keeps their id, so adding them again can't add one
 * twice.
 */
function KeptGuests({
  listed,
  onRestore,
  children,
}: {
  listed: Listed;
  onRestore: (listed: Listed) => void;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  useKeptControl(root, {
    label: "Guests",
    get: () => listed,
    set: (kept) => onRestore(kept as Listed),
  });
  return (
    <div ref={root} className="flex flex-col gap-4">
      {children}
    </div>
  );
}

export function AddGuestsDialog({
  open,
  onOpenChange,
  eventId,
  calendarName,
  spotsLeft,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  eventId: string;
  /** The Google calendar the invitations come from, when it has one. */
  calendarName: string | null;
  /** Spots under the attendance limit; null when there's no limit. */
  spotsLeft: number | null;
}) {
  const id = useId();
  const [side, setSide] = useState<Side>("email");
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState<Chosen[]>([]);
  const [adding, setAdding] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const full = spotsLeft !== null && spotsLeft <= 0;
  const over = spotsLeft !== null && chosen.length > spotsLeft;
  const canAdd =
    chosen.length > 0 && !over && !chosen.some((c) => c.problem) && !adding;

  function close(next: boolean) {
    if (adding) return;
    if (!next) {
      setSide("email");
      setText("");
      setChosen([]);
      setFailure(null);
    }
    onOpenChange(next);
  }

  /** Puts what was typed or pasted on the list: an address already there isn't added twice. */
  function take(raw: string) {
    const values = side === "email" ? splitAddresses(raw) : [raw.trim()];
    setChosen((rows) => {
      const have = new Set(
        rows
          .filter((r) => r.kind === "email")
          .map((r) => r.value.toLowerCase()),
      );
      const next = [...rows];
      for (const value of values.filter(Boolean)) {
        if (side === "email") {
          if (have.has(value.toLowerCase())) continue;
          have.add(value.toLowerCase());
        }
        next.push({
          key: crypto.randomUUID(),
          kind: side,
          value,
          problem:
            side === "email" && !isEmailAddress(value) ? NOT_EMAIL : null,
        });
      }
      return next;
    });
    setText("");
  }

  async function add() {
    setAdding(true);
    setFailure(null);
    const added = new Set<string>();
    let problem: string | null = null;
    let signedOut = false;
    // One at a time, so a refusal part-way leaves the rest on the list.
    for (const row of chosen) {
      try {
        const result = await within15s(
          addGuestToEvent({
            eventId,
            id: row.key,
            name: row.value,
            ...(row.kind === "email" ? { email: row.value } : {}),
          }),
        );
        if (result.ok) {
          added.add(row.key);
          continue;
        }
        // "You're signed out" opens over the dialog and says what happened.
        signedOut = isSignedOut(result);
        if (signedOut) break;
        problem =
          result.error === "invalid-input"
            ? (Object.values(result.fieldErrors).flat()[0] ?? FAILED)
            : FAILED;
      } catch {
        problem = FAILED;
      }
      break;
    }
    setAdding(false);
    if (problem || signedOut) {
      setChosen((rows) => rows.filter((r) => !added.has(r.key)));
      setFailure(problem);
      return;
    }
    toast.success(`Added ${plural(added.size, "guest", "guests")}.`);
    close(false);
  }

  const label =
    chosen.length > 0
      ? `Add ${plural(chosen.length, "guest", "guests")}`
      : "Add guests";

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        title="Add guests"
        // Changing how guests are added isn't something to lose.
        changed={text.trim() !== "" || chosen.length > 0}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={adding}>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              disabled={!canAdd || full}
              busy={adding}
              onClick={() => void add()}
            >
              {adding ? "Adding…" : label}
            </Button>
          </>
        }
      >
        <KeptGuests
          listed={{ side, text, chosen }}
          onRestore={(kept) => {
            setSide(kept.side);
            setText(kept.text);
            setChosen(kept.chosen);
          }}
        >
          {full && (
            <Flash
              variant="attention"
              action={
                <Link
                  href={`/events/${eventId}/edit`}
                  className="font-semibold text-link"
                >
                  Edit event
                </Link>
              }
            >
              {FULL}
            </Flash>
          )}
          {failure && <Flash variant="danger">{failure}</Flash>}
          <SegmentedControl
            label="Add guests"
            fill
            value={side}
            options={[
              { value: "email", label: "By email" },
              { value: "name", label: "By name only" },
            ]}
            onChange={(next) => {
              if (next === side) return;
              setSide(next);
              setText("");
            }}
          />
          <Field
            id={`${id}-text`}
            label={side === "email" ? "Email addresses" : "Name"}
            hint={
              side === "email"
                ? `Google emails each one an invitation${calendarName ? ` from the ${calendarName} calendar` : ""}. They answer in Google.`
                : "They're on the list, but nobody contacts them."
            }
          >
            {(props) => (
              <div className="flex flex-wrap gap-2">
                <input
                  {...props}
                  type="text"
                  inputMode={side === "email" ? "email" : undefined}
                  autoComplete="off"
                  autoCapitalize="off"
                  disabled={full || adding}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" ||
                      (side === "email" && e.key === ",")
                    ) {
                      e.preventDefault();
                      take(text);
                    }
                  }}
                  onPaste={(e) => {
                    const pasted = e.clipboardData.getData("text");
                    if (side === "email" && splitAddresses(pasted).length > 1) {
                      e.preventDefault();
                      take(text + " " + pasted);
                    }
                  }}
                  className={cn(fieldClass(), "min-w-20 flex-1")}
                />
                <Button
                  disabled={full || adding || !text.trim()}
                  onClick={() => take(text)}
                >
                  Add
                </Button>
              </div>
            )}
          </Field>
          {chosen.length > 0 && (
            <ul
              aria-label="Guests to add"
              className="overflow-hidden rounded-md border border-border-default"
            >
              {chosen.map((row) => (
                <li
                  key={row.key}
                  className="flex min-h-14 flex-wrap items-center gap-3 border-t border-border-muted px-3 first:border-0 max-lg:py-1 lg:min-h-11"
                >
                  {row.problem ? (
                    <SquareAvatar
                      icon={CircleAlert}
                      size={32}
                      className="bg-danger-muted text-danger-fg"
                    />
                  ) : row.kind === "email" ? (
                    <SquareAvatar icon={Mail} size={32} />
                  ) : (
                    <MemberAvatar
                      initials={guestInitials(row.value)}
                      size={32}
                    />
                  )}
                  <span className="min-w-20 flex-1">
                    <span className="block truncate">{row.value}</span>
                    {row.problem && (
                      <span className={cn("block text-danger-fg", TYPE.small)}>
                        {row.problem}
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${row.value}`}
                    disabled={adding}
                    onClick={() =>
                      setChosen((rows) => rows.filter((r) => r.key !== row.key))
                    }
                    className={buttonClass(
                      "invisible",
                      "icon",
                      "text-fg-muted",
                    )}
                  >
                    <X aria-hidden className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          {spotsLeft !== null &&
            !full &&
            (over ? (
              <p role="alert" className={cn("text-danger-fg", TYPE.small)}>
                {`${spotsLeft === 1 ? "Only 1 spot is" : `Only ${spotsLeft} spots are`} left. Remove a guest or raise the attendance limit.`}
              </p>
            ) : (
              <p className={cn("text-fg-muted", TYPE.small)}>
                {plural(spotsLeft, "spot", "spots")} left.
              </p>
            ))}
        </KeptGuests>
      </DialogContent>
    </Dialog>
  );
}
