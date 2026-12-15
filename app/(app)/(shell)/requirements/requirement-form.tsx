"use client";

import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ColorField } from "@/components/color-field";
import { DurationField } from "@/components/duration-field";
import { RequirementLabel } from "@/components/requirement-label";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { Flash } from "@/components/ui/flash";
import { Select } from "@/components/ui/select";
import { parseDuration } from "@/lib/duration";
import type { RequirementColor } from "@/lib/requirement-colors";
import { cn, within15s } from "@/lib/utils";
import type { Kind } from "@/server/requirements";
import { create, describeDelete, remove, update } from "./actions";

// DESIGN.md › Requirements, credit and tasks › The requirement form, on the
// form page pattern. Required amounts by account type are #88's; this form
// has the name, color, how it's counted, parts and outside credit.

export type Saved = {
  id: string;
  name: string;
  color: RequirementColor;
  kind: Kind;
  parts: { id: string; name: string }[];
  blockHandCredit: boolean;
  /** As the field shows it: "5h", "6", or empty. */
  cap: string;
};

const KINDS: { value: Kind; label: string; description: string }[] = [
  {
    value: "hours",
    label: "Hours and minutes",
    description: "Like 15 service hours.",
  },
  { value: "count", label: "A count", description: "Like 6 interviews." },
  {
    value: "percentage",
    label: "A percentage of events",
    description:
      "Like attending 75% of chapter meetings. Only events that give this requirement's credit count.",
  },
  {
    value: "counter",
    label: "Counter only",
    description: "Nothing is required. Nobody is behind on it.",
  },
];

const NAME_ERROR = "Give the requirement a name.";
const COUNT_ERROR = "Enter a whole number, like 6.";
const HOURS_ERROR = "Enter a length of time, like 1:30 or 1h 30m.";

type Part = { key: string; id?: string; name: string };
type Errors = { name?: string; cap?: string; kind?: string; form?: string };

function check(name: string, kind: Kind, blocked: boolean, cap: string) {
  const errors: Errors = {};
  if (!name.trim()) errors.name = NAME_ERROR;
  const typed = cap.trim();
  if (typed && !blocked && kind !== "percentage") {
    if (kind === "hours" && parseDuration(typed) === null) {
      errors.cap = HOURS_ERROR;
    }
    if (kind !== "hours" && !/^\d+$/.test(typed)) errors.cap = COUNT_ERROR;
  }
  return errors;
}

export function RequirementForm({
  saved,
  newColor,
}: {
  /** The requirement being edited; none for a new one. */
  saved?: Saved;
  /** A new requirement's color: the first one nothing else uses. */
  newColor: RequirementColor;
}) {
  const router = useRouter();
  // Sent with a new requirement, so a double submit makes one.
  const [newId] = useState(() => crypto.randomUUID());

  const [name, setName] = useState(saved?.name ?? "");
  const [color, setColor] = useState(saved?.color ?? newColor);
  const [kind, setKind] = useState<Kind>(saved?.kind ?? "hours");
  const [parts, setParts] = useState<Part[]>(
    () => saved?.parts.map((p) => ({ key: p.id, ...p })) ?? [],
  );
  const [blocked, setBlocked] = useState(saved?.blockHandCredit ?? false);
  const [cap, setCap] = useState(saved?.cap ?? "");
  // What the server refused; the fields' own checks run in the browser.
  const [refused, setRefused] = useState<Errors>({});
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const partToFocus = useRef<string | null>(null);

  const changed =
    name !== (saved?.name ?? "") ||
    color !== (saved?.color ?? newColor) ||
    kind !== (saved?.kind ?? "hours") ||
    blocked !== (saved?.blockHandCredit ?? false) ||
    cap !== (saved?.cap ?? "") ||
    JSON.stringify(parts.map((p) => p.name)) !==
      JSON.stringify(saved?.parts.map((p) => p.name) ?? []);

  // Checked on save, then on each change once shown (DESIGN.md › Forms).
  const errors: Errors = checked
    ? {
        ...check(name, kind, blocked, cap),
        kind: refused.kind,
        form: refused.form,
      }
    : refused;

  // Leaving the page with changes asks first (DESIGN.md › Form page).
  useEffect(() => {
    if (!changed || saving) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [changed, saving]);

  useEffect(() => {
    if (!partToFocus.current) return;
    document.getElementById(`part-${partToFocus.current}`)?.focus();
    partToFocus.current = null;
  }, [parts]);

  const back = saved ? `/requirements/${saved.id}` : "/requirements";
  const hasCap = !blocked && kind !== "percentage";
  const kindOption = KINDS.find((k) => k.value === kind)!;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = check(name, kind, blocked, cap);
    setChecked(true);
    setRefused({});
    const first = (["name", "cap"] as const).find((k) => found[k]);
    if (first) {
      document.getElementById(first)?.focus();
      return;
    }
    setSaving(true);
    const fields = {
      name: name.trim(),
      color,
      kind,
      blockHandCredit: blocked,
      cap: hasCap && cap.trim() ? cap.trim() : null,
    };
    try {
      const result = await within15s(
        saved
          ? update({
              id: saved.id,
              ...fields,
              parts: parts.map((p) =>
                p.id ? { id: p.id, name: p.name.trim() } : p.name.trim(),
              ),
            })
          : create({
              id: newId,
              ...fields,
              parts: parts.map((p) => p.name.trim()),
            }),
      );
      if (result.ok) {
        toast.success("Saved.");
        router.push(`/requirements/${result.data.id}`);
        return;
      }
      if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setChecked(false);
        setRefused({
          name: f.name?.[0],
          cap: f.cap?.[0],
          kind: f.kind?.[0],
          form: f[""]?.[0],
        });
      } else {
        throw new Error(result.error);
      }
    } catch {
      // Placeholder copy, after DESIGN.md › Error states › An action failed.
      toast.error("Couldn't save the requirement. Try again.");
    }
    setSaving(false);
  }

  function cancel() {
    if (changed) setLeaving(true);
    else router.push(back);
  }

  const problems = [errors.name, errors.cap, errors.kind].filter(Boolean);

  const buttons = (bar: boolean) => (
    <>
      <Button
        type="submit"
        variant="primary"
        size={bar ? "bar" : "control"}
        busy={saving}
        className={bar ? "flex-1 md:flex-none" : undefined}
      >
        {saving ? "Saving…" : saved ? "Save changes" : "Create requirement"}
      </Button>
      <Button
        variant="invisible"
        size={bar ? "bar" : "control"}
        onClick={cancel}
        disabled={saving}
      >
        Cancel
      </Button>
    </>
  );

  return (
    <form onSubmit={save} noValidate className="pt-2 pb-[69px] lg:pb-0">
      {problems.length > 1 && (
        <Flash variant="danger" className="mb-4">
          <span className="block font-semibold">
            Fix {problems.length} problems before saving.
          </span>
          <ul className="mt-1 list-disc pl-5">
            {errors.name && (
              <li>
                <a href="#name" className="inline-block py-3 underline md:py-0">
                  {errors.name}
                </a>
              </li>
            )}
            {errors.cap && (
              <li>
                <a href="#cap" className="inline-block py-3 underline md:py-0">
                  {errors.cap}
                </a>
              </li>
            )}
          </ul>
        </Flash>
      )}
      {errors.form && (
        <Flash variant="danger" className="mb-4">
          {errors.form}
        </Flash>
      )}

      <div className="flex flex-col gap-4">
        <Field id="name" label="Name" error={errors.name}>
          {(props) => (
            <input
              {...props}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
              maxLength={80}
              className={fieldClass(errors.name)}
            />
          )}
        </Field>

        <div>
          <ColorField
            value={color}
            onChange={setColor}
            hint="Its calendar and credit labels use this color."
          />
          <div className="mt-2 flex items-center gap-2">
            <span className={cn("text-fg-muted", TYPE.small)}>Preview</span>
            <RequirementLabel color={color}>
              {name.trim() || "…"} {kind === "hours" ? "3h" : "1"}
            </RequirementLabel>
          </div>
        </div>
      </div>

      <h2 className="mt-8 mb-2 text-base leading-6 font-semibold">
        Required amount
      </h2>
      <Field
        id="kind"
        label="How it's counted"
        error={errors.kind}
        below={kindOption.description}
      >
        {(props) => (
          <Select
            {...props}
            value={kind}
            onChange={(v) => setKind(v as Kind)}
            options={KINDS}
            error={errors.kind}
            className="md:w-80"
          />
        )}
      </Field>

      <div className="mt-8">
        <p className="font-semibold">
          Parts <span className="font-normal text-fg-muted">Optional</span>
        </p>
        <p id="parts-hint" className={cn("mt-1 text-fg-muted", TYPE.small)}>
          Split it into named parts, like Chapter, Campus and Community. Each
          credit goes to one part.
        </p>
        {parts.length > 0 && (
          <ul className="mt-2 flex flex-col gap-2">
            {parts.map((p, i) => (
              <li key={p.key} className="flex items-center gap-2">
                <input
                  id={`part-${p.key}`}
                  aria-label={`Part ${i + 1}`}
                  aria-describedby="parts-hint"
                  value={p.name}
                  onChange={(e) =>
                    setParts((all) =>
                      all.map((x) =>
                        x.key === p.key ? { ...x, name: e.target.value } : x,
                      ),
                    )
                  }
                  autoComplete="off"
                  maxLength={40}
                  className={fieldClass()}
                />
                <Button
                  variant="invisible"
                  size="icon"
                  aria-label={`Remove part ${p.name.trim() || i + 1}`}
                  onClick={() =>
                    setParts((all) => all.filter((x) => x.key !== p.key))
                  }
                >
                  <X aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
        {parts.length < 20 && (
          <Button
            className="mt-2"
            onClick={() => {
              const k = crypto.randomUUID();
              partToFocus.current = k;
              setParts((all) => [...all, { key: k, name: "" }]);
            }}
          >
            <Plus aria-hidden />
            Add a part
          </Button>
        )}
      </div>

      <h2 className="mt-8 mb-2 text-base leading-6 font-semibold">
        Credit from outside chapter events
      </h2>
      <div className="flex flex-col gap-4">
        <label className="flex min-h-11 items-start gap-2 md:min-h-0">
          <input
            type="checkbox"
            checked={blocked}
            onChange={(e) => setBlocked(e.target.checked)}
            aria-describedby="blocked-hint"
            className="mt-[3px] size-4 shrink-0 accent-[var(--accent-emphasis)]"
          />
          <span>
            <span className="block font-semibold">
              Block credit added by hand
            </span>
            <span
              id="blocked-hint"
              className={cn("block text-fg-muted", TYPE.small)}
            >
              Credit for it then comes only from events.
            </span>
          </span>
        </label>
        {hasCap &&
          (kind === "hours" ? (
            <DurationField
              id="cap"
              label="Cap on outside credit"
              optional
              hint="Credit added by hand counts up to this much a term. Leave it empty for no cap."
              value={cap}
              onChange={setCap}
              error={errors.cap}
            />
          ) : (
            <Field
              id="cap"
              label="Cap on outside credit"
              optional
              hint="Credit added by hand counts up to this much a term. Leave it empty for no cap."
              error={errors.cap}
            >
              {(props) => (
                <input
                  {...props}
                  value={cap}
                  onChange={(e) => setCap(e.target.value)}
                  inputMode="numeric"
                  autoComplete="off"
                  className={cn(fieldClass(errors.cap), "md:w-[72px]")}
                />
              )}
            </Field>
          ))}
      </div>

      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div className="fixed inset-x-0 bottom-[calc(48px+env(safe-area-inset-bottom))] z-20 flex min-h-[69px] items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[480px]:bottom-[calc(56px+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden">
        {buttons(true)}
      </div>

      {saved && <DeleteSection saved={saved} name={saved.name} />}

      <Dialog open={leaving} onOpenChange={setLeaving}>
        <DialogContent
          title="Leave without saving?"
          description="Your changes won't be saved."
          footer={
            <>
              <DialogClose asChild>
                <Button>Keep editing</Button>
              </DialogClose>
              <Button variant="danger" onClick={() => router.push(back)}>
                Leave
              </Button>
            </>
          }
        />
      </Dialog>
    </form>
  );
}

type Changes = {
  credits: number;
  members: number;
  events: number;
  upcomingMainEvents: number;
};

/** DESIGN.md › The requirement form › Delete, with its confirmation. */
function DeleteSection({ saved, name }: { saved: Saved; name: string }) {
  const router = useRouter();
  const [changes, setChanges] = useState<Changes | null>(null);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function open() {
    if (loading) return;
    setLoading(true);
    try {
      const result = await within15s(describeDelete({ id: saved.id }));
      if (!result.ok) throw new Error(result.error);
      setChanges(result.data);
    } catch {
      // Placeholder copy, after DESIGN.md › Error states › An action failed.
      toast.error(`Couldn't delete ${name}. Try again.`);
    }
    setLoading(false);
  }

  async function confirm() {
    if (deleting) return;
    setDeleting(true);
    try {
      const result = await within15s(remove({ id: saved.id }));
      if (!result.ok) throw new Error(result.error);
      toast.success(`Deleted ${name}.`);
      router.push("/requirements");
    } catch {
      toast.error(`Couldn't delete ${name}. Try again.`);
      setDeleting(false);
    }
  }

  const blocked = (changes?.upcomingMainEvents ?? 0) > 0;
  const rows = changes
    ? [
        changes.credits > 0 &&
          `${changes.credits} ${changes.credits === 1 ? "credit" : "credits"} for ${changes.members} ${changes.members === 1 ? "member is" : "members are"} deleted`,
        changes.events > 0 &&
          `${changes.events} ${changes.events === 1 ? "event stops" : "events stop"} giving ${name} credit`,
      ].filter((r): r is string => Boolean(r))
    : [];

  return (
    <section className="mt-8 border-t border-border-default pt-6">
      <h2 className="text-base leading-6 font-semibold">Delete requirement</h2>
      <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
        Its credit and required amounts are deleted for every term.
      </p>
      <Button
        variant="danger-outline"
        className="mt-3"
        busy={loading}
        onClick={open}
      >
        Delete requirement…
      </Button>

      <Dialog
        open={changes !== null}
        onOpenChange={(o) => !o && !deleting && setChanges(null)}
      >
        {changes && (
          <DialogContent
            title={`Delete ${name}?`}
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={deleting}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  busy={deleting}
                  disabled={blocked}
                  onClick={confirm}
                >
                  Delete requirement
                </Button>
              </>
            }
          >
            {blocked && (
              <Flash variant="danger" className="mb-3">
                {changes.upcomingMainEvents} upcoming{" "}
                {changes.upcomingMainEvents === 1 ? "event has" : "events have"}{" "}
                {name} as their main requirement. Give them another main
                requirement first.
              </Flash>
            )}
            <ul className="overflow-hidden rounded-md border border-border-default">
              {(rows.length ? rows : ["Nobody has credit for it yet."]).map(
                (row) => (
                  <li
                    key={row}
                    className="border-t border-border-muted px-4 py-2 first:border-0"
                  >
                    {row}
                  </li>
                ),
              )}
            </ul>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}
