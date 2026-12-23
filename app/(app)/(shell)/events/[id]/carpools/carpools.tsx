"use client";

import { Car, Ellipsis } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/label";
import { TimePicker } from "@/components/ui/time-picker";
import { TYPE } from "@/components/ui/type";
import { plural } from "@/lib/family-tree";
import { useOnOpen } from "@/lib/use-on-open";
import { cn, within15s } from "@/lib/utils";
import { change, leave, offer, stop, take } from "./actions";

export type Person = {
  id: string;
  name: string;
  initials: string;
  photo: string | null;
};

export type CarView = {
  driver: Person;
  seats: number;
  seatsLeft: number;
  leavingFrom: string | null;
  leavingAt: number | null;
  /** "Leaving from … at …", or null when the driver gave neither. */
  leaving: string | null;
  riders: Person[];
};

// Placeholder copy, not yet worded by the designer.
const FAILED = "Couldn't save. Try again.";

type Result =
  | { ok: true }
  | { ok: false; error: string; fieldErrors?: Record<string, string[]> };

/** Runs an action: true when it saved, otherwise its message as a toast. */
async function run(call: () => Promise<Result>): Promise<boolean> {
  try {
    const r = await within15s(call());
    if (r.ok) return true;
    const message =
      r.error === "invalid-input" && r.fieldErrors
        ? Object.values(r.fieldErrors).flat()[0]
        : null;
    toast.error(message ?? FAILED);
  } catch {
    toast.error(FAILED);
  }
  return false;
}

const seatWords = (n: number) => `${n} ${n === 1 ? "seat" : "seats"}`;

export function Carpools({
  eventId,
  viewer,
  signedUp,
  canOffer,
  over,
  droppedBy,
  cars,
}: {
  eventId: string;
  viewer: string;
  signedUp: boolean;
  canOffer: boolean;
  /** Why nothing here can change anymore, or null while it can. */
  over: string | null;
  /** Who stopped driving the member, while they have no other seat. */
  droppedBy: string | null;
  cars: CarView[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const inCar = cars.some(
    (c) => c.driver.id === viewer || c.riders.some((r) => r.id === viewer),
  );

  async function act(call: () => Promise<Result>, done: string) {
    setBusy(true);
    const saved = await run(call);
    if (saved) toast.success(done);
    // A seat taken a moment earlier shows as Full once the page reloads.
    router.refresh();
    setBusy(false);
  }

  const flash = over ? (
    <Flash variant="info">{over}</Flash>
  ) : !signedUp ? (
    <Flash variant="info">Sign up for the event to drive or take a seat.</Flash>
  ) : (
    droppedBy && (
      <Flash variant="attention">
        {droppedBy} stopped driving, so you don&apos;t have a seat. Take another
        one below.
      </Flash>
    )
  );

  if (cars.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {flash}
        <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
          <Car aria-hidden className="size-6 text-fg-muted" />
          <h2 className="text-base leading-6 font-semibold">
            {/* Placeholder copy for the first, not yet worded by the designer. */}
            {over ? "No one offered to drive" : "No one's driving yet"}
          </h2>
          {!over && (
            <p className="text-fg-muted">
              Offer to drive and others can take a seat.
            </p>
          )}
          {canOffer && (
            <OfferButton eventId={eventId} variant="default" className="mt-2" />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {flash}
      {cars.map((car) => {
        const driving = car.driver.id === viewer;
        const riding = car.riders.some((r) => r.id === viewer);
        const seatButton = over ? null : riding ? (
          <SeatButton
            label="Leave car"
            busy={busy}
            onClick={() =>
              void act(
                () => leave({ eventId }),
                // Placeholder copy, not yet worded by the designer.
                "You left the car.",
              )
            }
          />
        ) : (
          signedUp &&
          !inCar &&
          car.seatsLeft > 0 && (
            <SeatButton
              label="Take a seat"
              busy={busy}
              onClick={() =>
                void act(
                  () => take({ eventId, driverId: car.driver.id }),
                  `You're riding with ${car.driver.name}.`,
                )
              }
            />
          )
        );
        return (
          <section
            key={car.driver.id}
            aria-label={`${car.driver.name}'s car`}
            className="overflow-hidden rounded-md border border-border-default bg-canvas"
          >
            <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
              <MemberAvatar
                initials={car.driver.initials}
                photoUrl={car.driver.photo}
                size={24}
              />
              <h2 className={cn("min-w-0 truncate", TYPE.itemTitle)}>
                {car.driver.name}&apos;s car
              </h2>
              {car.seatsLeft > 0 ? (
                <span className={cn("shrink-0 text-fg-muted", TYPE.small)}>
                  {car.seatsLeft} of {plural(car.seats, "seat")} left
                </span>
              ) : (
                <StatusLabel>Full</StatusLabel>
              )}
              <span className="ml-auto flex shrink-0 items-center gap-2">
                {seatButton && (
                  <span className="max-md:hidden">{seatButton}</span>
                )}
                {driving && !over && <DriverMenu eventId={eventId} car={car} />}
              </span>
            </div>
            <ul>
              {car.leaving && (
                <li
                  className={cn(
                    "border-border-muted px-4 py-3 text-fg-muted not-first:border-t",
                    TYPE.small,
                  )}
                >
                  {car.leaving}
                </li>
              )}
              {car.riders.map((r) => (
                <li
                  key={r.id}
                  className="flex items-center gap-3 border-border-muted px-4 py-3 not-first:border-t"
                >
                  <MemberAvatar
                    initials={r.initials}
                    photoUrl={r.photo}
                    size={32}
                  />
                  <span className="min-w-0 truncate font-semibold">
                    {r.name}
                  </span>
                  {r.id === viewer && (
                    <StatusLabel variant="accent">You</StatusLabel>
                  )}
                </li>
              ))}
              {seatButton && (
                <li className="border-border-muted px-4 py-3 not-first:border-t md:hidden [&>button]:w-full">
                  {seatButton}
                </li>
              )}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function SeatButton({
  label,
  busy,
  onClick,
}: {
  label: string;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      size="control"
      className="w-full md:h-10 lg:h-7 lg:px-2 lg:text-xs"
      disabled={busy}
      onClick={onClick}
    >
      {label}
    </Button>
  );
}

/** "Offer to drive": green in the header on tablet and desktop, a full-width default button under the title on phones. */
export function OfferButton({
  eventId,
  variant = "primary",
  className,
}: {
  eventId: string;
  variant?: "primary" | "default";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {variant === "primary" ? (
        <>
          <Button
            variant="primary"
            className="max-md:hidden"
            onClick={() => setOpen(true)}
          >
            Offer to drive
          </Button>
          <Button className="w-full md:hidden" onClick={() => setOpen(true)}>
            Offer to drive
          </Button>
        </>
      ) : (
        <Button className={className} onClick={() => setOpen(true)}>
          Offer to drive
        </Button>
      )}
      <CarForm eventId={eventId} open={open} onOpenChange={setOpen} />
    </>
  );
}

/** The driver's "…": Change seats and Stop driving. */
function DriverMenu({ eventId, car }: { eventId: string; car: CarView }) {
  const [editing, setEditing] = useState(false);
  const [stopping, setStopping] = useState(false);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          {/* Placeholder name, not yet worded by the designer. */}
          <Button size="icon" variant="invisible" aria-label="Car options">
            <Ellipsis aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setEditing(true)}>
            Change seats…
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-danger-fg"
            onSelect={() => setStopping(true)}
          >
            Stop driving…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <CarForm
        eventId={eventId}
        open={editing}
        onOpenChange={setEditing}
        car={car}
      />
      <StopDriving
        eventId={eventId}
        riders={car.riders.length}
        open={stopping}
        onOpenChange={setStopping}
      />
    </>
  );
}

/** Offer to drive, or with `car`, Change seats. */
function CarForm({
  eventId,
  open,
  onOpenChange,
  car,
}: {
  eventId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  car?: CarView;
}) {
  const router = useRouter();
  const [seats, setSeats] = useState(String(car?.seats ?? 3));
  const [from, setFrom] = useState(car?.leavingFrom ?? "");
  const [at, setAt] = useState<number | null>(car?.leavingAt ?? null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  useOnOpen(open, () => {
    setSeats(String(car?.seats ?? 3));
    setFrom(car?.leavingFrom ?? "");
    setAt(car?.leavingAt ?? null);
    setError(null);
  });

  async function save() {
    const n = Number(seats);
    if (!Number.isInteger(n) || n < 1) {
      return setError("Enter at least 1 seat.");
    }
    setSaving(true);
    setError(null);
    const input = { eventId, seats: n, leavingFrom: from, leavingAt: at };
    try {
      const r: Result = await within15s<Result>(
        car ? change(input) : offer(input),
      );
      if (r.ok) {
        toast.success(
          car
            ? // Placeholder copy, not yet worded by the designer.
              "Saved."
            : `You're driving. ${seatWords(n)} ${n === 1 ? "is" : "are"} open.`,
        );
        onOpenChange(false);
        router.refresh();
      } else if (r.fieldErrors?.[""]?.[0]) {
        // Not about a field: the page is out of date, so show it as it is now.
        toast.error(r.fieldErrors[""][0]);
        onOpenChange(false);
        router.refresh();
      } else if (r.error === "invalid-input") {
        setError(Object.values(r.fieldErrors ?? {}).flat()[0] ?? FAILED);
      } else {
        toast.error(FAILED);
      }
    } catch {
      toast.error(FAILED);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent
        title={car ? "Change seats" : "Offer to drive"}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={saving}>Cancel</Button>
            </DialogClose>
            <Button variant="primary" busy={saving} onClick={() => void save()}>
              {car ? "Save changes" : "Offer to drive"}
            </Button>
          </>
        }
      >
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Field id="car-seats" label="Seats for riders" error={error}>
            {(props) => (
              <input
                {...props}
                type="number"
                inputMode="numeric"
                min={1}
                max={20}
                value={seats}
                onChange={(e) => setSeats(e.target.value)}
                className={cn(fieldClass(error ?? undefined), "w-18")}
              />
            )}
          </Field>
          <Field id="car-from" label="Leaving from" optional>
            {(props) => (
              <input
                {...props}
                value={from}
                maxLength={200}
                onChange={(e) => setFrom(e.target.value)}
                className={fieldClass()}
              />
            )}
          </Field>
          <Field id="car-at" label="Leaving at" optional>
            {(props) => (
              <TimePicker
                id={props.id}
                label="Leaving at"
                value={at}
                onChange={setAt}
              />
            )}
          </Field>
          <button type="submit" hidden />
        </form>
      </DialogContent>
    </Dialog>
  );
}

function StopDriving({
  eventId,
  riders,
  open,
  onOpenChange,
}: {
  eventId: string;
  riders: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const told: ReactNode =
    riders === 0
      ? // Placeholder copy, not yet worded by the designer.
        "No one is riding with you."
      : riders === 1
        ? "Your 1 rider is told and loses their seat."
        : `Your ${riders} riders are told and lose their seat.`;

  async function confirm() {
    setSaving(true);
    if (await run(() => stop({ eventId }))) {
      // Placeholder copy, not yet worded by the designer.
      toast.success("You stopped driving.");
      onOpenChange(false);
    }
    router.refresh();
    setSaving(false);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !saving && onOpenChange(next)}>
      <DialogContent
        title="Stop driving?"
        description={told}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={saving}>Keep driving</Button>
            </DialogClose>
            <Button
              variant="danger"
              busy={saving}
              onClick={() => void confirm()}
            >
              Stop driving
            </Button>
          </>
        }
      />
    </Dialog>
  );
}
