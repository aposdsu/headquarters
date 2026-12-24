"use client";

import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { startTransition, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { ColorField } from "@/components/color-field";
import { DurationField } from "@/components/duration-field";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { RequirementLabel } from "@/components/requirement-label";
import { useKeptRows } from "@/components/signed-out/use-kept-rows";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, FieldError, fieldClass, fieldTap } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { Flash } from "@/components/ui/flash";
import { Select } from "@/components/ui/select";
import { MemberAvatar } from "@/components/ui/avatar";
import { useRefusedField } from "@/components/use-refused-field";
import { durationInWords, parseDuration } from "@/lib/duration";
import { focusField } from "@/lib/focus-field";
import { saidKeptFirst } from "@/lib/kept-first";
import type { RequirementColor } from "@/lib/requirement-colors";
import { readAmount, resolveTargets } from "@/lib/targets";
import { cn, within15s } from "@/lib/utils";
import type { TargetChange } from "@/server/actions/requirements";
import type { Kind } from "@/server/requirements";
import {
  create,
  describeDelete,
  describeTargets,
  remove,
  update,
} from "./actions";
import { amountFigure, amountText, capFigure } from "./figures";

// The requirement form, a form page: the name, color, how it's counted, the
// required amount for each account type, parts and outside credit.

/** An account type, for the form's row of it. */
export type FormAccountType = {
  id: string;
  name: string;
  buildsOnId: string | null;
};

export type Saved = {
  id: string;
  name: string;
  color: RequirementColor;
  kind: Kind;
  parts: { id: string; name: string }[];
  blockHandCredit: boolean;
  /** As the field shows it: "5h", "6", or empty. */
  cap: string;
  /** Someone has credit for it that was added by hand. */
  hasHandCredit: boolean;
  /** Each account type's own amount as its field shows it, by account type id. */
  targets: Record<string, string>;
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

const partName = (part: Part) => part.name.trim().toLowerCase();
type Errors = {
  name?: string;
  cap?: string;
  kind?: string;
  targets?: string;
  form?: string;
  /** Each account type's amount that can't be read, by account type id. */
  byType?: Record<string, string>;
};

function check(
  name: string,
  kind: Kind,
  blocked: boolean,
  cap: string,
  types: FormAccountType[],
  targets: Record<string, string>,
) {
  const errors: Errors = {};
  if (kind !== "counter") {
    for (const t of types) {
      const typed = targets[t.id]?.trim();
      const read = typed ? readAmount(kind, typed, t.name) : null;
      if (read !== null && typeof read === "object") {
        errors.byType = { ...errors.byType, [t.id]: read.error };
      }
    }
  }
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

type Props = {
  /** The requirement being edited; none for a new one. */
  saved?: Saved;
  /** A new requirement's color: the first one nothing else uses. */
  newColor: RequirementColor;
  /** The chapter's account types, in its order. */
  types: FormAccountType[];
};

export const RequirementForm = startsAfresh(OpenRequirementForm);

function OpenRequirementForm(props: Props) {
  // The page is kept for when the member comes back, so after a requirement is
  // created an empty form, with a new id, waits for the next one.
  const [round, setRound] = useState(0);
  return <Form key={round} {...props} created={() => setRound((r) => r + 1)} />;
}

function Form({
  saved,
  newColor,
  types,
  created,
}: Props & { created: () => void }) {
  const router = useRouter();
  // Sent with a new requirement, so a double submit makes one.
  const [newId] = useState(() => crypto.randomUUID());

  const [name, setName] = useState(saved?.name ?? "");
  const [color, setColor] = useState(saved?.color ?? newColor);
  const [kind, setKind] = useState<Kind>(saved?.kind ?? "hours");
  const savedParts = saved?.parts.map((p) => ({ key: p.id, ...p })) ?? [];
  const [parts, setParts] = useState<Part[]>(savedParts);
  const partsBox = useRef<HTMLDivElement>(null);
  useKeptRows<Part>(partsBox, {
    label: "Parts",
    rows: parts,
    saved: savedParts,
    nameOf: partName,
    onRestore: setParts,
  });
  const [blocked, setBlocked] = useState(saved?.blockHandCredit ?? false);
  const [cap, setCap] = useState(saved?.cap ?? "");
  const [targets, setTargets] = useState<Record<string, string>>(
    saved?.targets ?? {},
  );
  // Who a change to the amounts affects, while "Save new required amounts?" is open.
  const [affects, setAffects] = useState<TargetChange | null>(null);
  // What the server refused; the fields' own checks run in the browser.
  const [refused, setRefused] = useState<Errors>({});
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const { keep, showLatest, refused: notSaved } = useKeptPage();
  const focusRefused = useRefusedField();
  const partToFocus = useRef<string | null>(null);

  // Checked on save, then on each change once shown.
  const errors: Errors = checked
    ? {
        ...check(name, kind, blocked, cap, types, targets),
        kind: refused.kind,
        targets: refused.targets,
        form: refused.form,
      }
    : refused;

  const {
    go,
    question,
    saved: nowSaved,
  } = useAskBeforeLeaving({
    typed: [
      name,
      color,
      kind,
      blocked,
      cap,
      // One left empty is the same as one never typed in.
      Object.entries(targets)
        .map(([id, amount]) => [id, amount.trim()] as const)
        .filter(([, amount]) => amount)
        .sort(([a], [b]) => a.localeCompare(b)),
      parts.map((p) => p.name),
    ],
    showsSaved: !!saved,
    saving,
  });

  useEffect(() => {
    if (!partToFocus.current) return;
    document.getElementById(`part-${partToFocus.current}`)?.focus();
    partToFocus.current = null;
  }, [parts]);

  const back = saved ? `/requirements/${saved.id}` : "/requirements";
  const hasCap = !blocked && kind !== "percentage";
  const typedCap = hasCap && cap.trim() ? cap.trim() : null;
  const kindOption = KINDS.find((k) => k.value === kind)!;

  // Only the account types with an amount typed: the others owe nothing of
  // their own, and sending every one would go past what a save accepts once
  // a chapter has more than a hundred account types.
  const typedTargets = types.flatMap((t) => {
    const amount = kind === "counter" ? "" : (targets[t.id]?.trim() ?? "");
    return amount ? [{ accountTypeId: t.id, amount }] : [];
  });

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = check(name, kind, blocked, cap, types, targets);
    setChecked(true);
    setRefused({});
    const firstType = types.find((t) => found.byType?.[t.id]);
    const first = found.name
      ? "name"
      : firstType
        ? `target-${firstType.id}`
        : found.cap
          ? "cap"
          : null;
    if (first) {
      focusField(first);
      return;
    }
    // A change to what members owe, or to how much credit counts, asks first,
    // saying who it affects.
    if (
      saved &&
      (kind !== saved.kind ||
        targetsChanged(targets, saved.targets) ||
        (hasCap && cap.trim() !== saved.cap))
    ) {
      setSaving(true);
      keep();
      try {
        const result = await within15s(
          describeTargets({
            id: saved.id,
            kind,
            targets: typedTargets,
            blockHandCredit: blocked,
            cap: typedCap,
          }),
          { read: true },
        );
        if (!result.ok && notSaved(result.error)) {
          setSaving(false);
          return;
        }
        if (!result.ok) throw new Error(result.error);
        if (result.data.members > 0 || result.data.cap) {
          setAffects(result.data);
          setSaving(false);
          return;
        }
      } catch {
        // Placeholder copy, not yet worded by the designer.
        toast.error("Couldn't save the requirement. Try again.");
        setSaving(false);
        return;
      }
    }
    await send();
  }

  async function send() {
    setSaving(true);
    keep();
    const fields = {
      name: name.trim(),
      color,
      kind,
      blockHandCredit: blocked,
      cap: typedCap,
      targets: typedTargets,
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
        setAffects(null);
        if (
          !saidKeptFirst(result, {
            label: "Edit",
            onClick: () => router.push(`/requirements/${newId}/edit`),
          })
        ) {
          toast.success("Saved.");
        }
        nowSaved();
        startTransition(() => {
          if (saved) setSaving(false);
          else created();
          showLatest();
          router.push(`/requirements/${result.data.id}`);
        });
        return;
      }
      if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setChecked(false);
        setAffects(null);
        setRefused({
          name: f.name?.[0],
          cap: f.cap?.[0],
          kind: f.kind?.[0],
          targets: f.targets?.[0],
          form: f[""]?.[0],
        });
        focusRefused(
          (["name", "kind", "cap"] as const).find((k) => f[k]) ?? "refused",
        );
      } else if (notSaved(result.error)) {
        setAffects(null);
      } else {
        throw new Error(result.error);
      }
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save the requirement. Try again.");
    }
    setSaving(false);
  }

  const cancel = () => go(back);

  const typeErrors = types.flatMap((t) =>
    errors.byType?.[t.id] ? [{ id: t.id, message: errors.byType[t.id]! }] : [],
  );
  const problems = [
    errors.name,
    ...typeErrors.map((e) => e.message),
    errors.targets,
    errors.cap,
    errors.kind,
  ].filter(Boolean);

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
    <form onSubmit={save} noValidate className="pt-2 pb-17.25 lg:pb-0">
      <KeptNotice thing="requirement" busy={saving} />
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
            {typeErrors.map((e) => (
              <li key={e.id}>
                <a
                  href={`#target-${e.id}`}
                  className="inline-block py-3 underline md:py-0"
                >
                  {e.message}
                </a>
              </li>
            ))}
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
      {(errors.form || (problems.length === 1 && errors.targets)) && (
        <Flash id="refused" tabIndex={-1} variant="danger" className="mb-4">
          {errors.form ?? errors.targets}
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
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className={cn("text-fg-muted", TYPE.small)}>Preview</span>
            <span className="flex min-w-32 flex-1">
              <RequirementLabel color={color}>
                {name.trim() || "…"} {kind === "hours" ? "3h" : "1"}
              </RequirementLabel>
            </span>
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

      {kind !== "counter" && (
        <Targets
          kind={kind}
          types={types}
          typed={targets}
          onChange={(id, value) => setTargets((t) => ({ ...t, [id]: value }))}
          errors={errors.byType ?? {}}
        />
      )}

      <div ref={partsBox} className="mt-8">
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
                <label className={cn(fieldTap, "flex-1")}>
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
                </label>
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
              {blocked &&
                saved?.hasHandCredit &&
                kind === saved.kind &&
                (saved.cap && kind !== "percentage"
                  ? ` Credit already added by hand stays, and still counts up to ${saved.cap} a member.`
                  : " Credit already added by hand stays.")}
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
                  maxLength={40}
                  inputMode="numeric"
                  autoComplete="off"
                  className={cn(fieldClass(errors.cap), "md:w-18")}
                />
              )}
            </Field>
          ))}
      </div>

      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
      >
        {buttons(true)}
      </div>

      {saved && <DeleteSection saved={saved} name={saved.name} />}

      <SaveAmounts
        change={affects}
        name={saved?.name ?? name}
        kind={kind}
        saving={saving}
        onSave={send}
        onCancel={() => setAffects(null)}
      />

      {question}
    </form>
  );
}

type Changes = {
  credits: number;
  members: number;
  events: number;
  upcomingMainEvents: number;
  /** Its calendar, which goes with it, and whether it was never in Google. */
  calendar: { name: string; onlyInHq?: boolean } | null;
};

/** Delete, behind a confirmation that lists what the deletion changes. */
function DeleteSection({ saved, name }: { saved: Saved; name: string }) {
  const router = useRouter();
  const [changes, setChanges] = useState<Changes | null>(null);
  const [loading, setLoading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { keep, leave, refused } = useKeptPage();

  async function open() {
    if (loading) return;
    setLoading(true);
    keep();
    try {
      const result = await within15s(describeDelete({ id: saved.id }), {
        read: true,
      });
      if (result.ok) setChanges(result.data);
      else if (!refused(result.error)) throw new Error(result.error);
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error(`Couldn't delete ${name}. Try again.`);
    }
    setLoading(false);
  }

  async function confirm() {
    if (deleting) return;
    setDeleting(true);
    keep();
    try {
      const result = await within15s(remove({ id: saved.id }));
      if (!result.ok && refused(result.error)) {
        setChanges(null);
        setDeleting(false);
        return;
      }
      if (!result.ok) throw new Error(result.error);
      leave();
      toast.success(`Deleted ${name}.`);
      router.push("/requirements");
    } catch {
      toast.error(`Couldn't delete ${name}. Try again.`);
      setDeleting(false);
    }
  }

  const blocked = (changes?.upcomingMainEvents ?? 0) > 0;
  const gone = changes
    ? [
        changes.credits > 0 &&
          `${changes.credits} ${changes.credits === 1 ? "credit" : "credits"} for ${changes.members} ${changes.members === 1 ? "member is" : "members are"} deleted`,
        changes.events > 0 &&
          `${changes.events} ${changes.events === 1 ? "event stops" : "events stop"} giving ${name} credit`,
      ].filter((r): r is string => Boolean(r))
    : [];
  const rows = [
    ...(gone.length ? gone : ["Nobody has credit for it yet."]),
    ...(changes?.calendar
      ? [
          `The ${changes.calendar.name} calendar is removed${changes.calendar.onlyInHq ? "" : " from Google Calendar"}`,
        ]
      : []),
  ];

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
              {rows.map((row) => (
                <li
                  key={row}
                  className="border-t border-border-muted px-4 py-2 first:border-0"
                >
                  {row}
                </li>
              ))}
            </ul>
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}

/** Whether any account type's typed amount differs from what was saved. */
function targetsChanged(
  typed: Record<string, string>,
  saved: Record<string, string>,
): boolean {
  const ids = new Set([...Object.keys(typed), ...Object.keys(saved)]);
  return [...ids].some(
    (id) => (typed[id] ?? "").trim() !== (saved[id] ?? "").trim(),
  );
}

/**
 * Required amount by account type: one row per type with its amount field.
 * An empty field for a type that builds on another shows that type's amount
 * as its placeholder.
 */
function Targets({
  kind,
  types,
  typed,
  onChange,
  errors,
}: {
  kind: Kind;
  types: FormAccountType[];
  typed: Record<string, string>;
  onChange: (accountTypeId: string, value: string) => void;
  errors: Record<string, string>;
}) {
  const read = (id: string) => {
    const text = typed[id]?.trim();
    const amount = text ? readAmount(kind, text) : null;
    return typeof amount === "number" ? amount : null;
  };
  const own = new Map<string, number>();
  for (const t of types) {
    const amount = read(t.id);
    if (amount !== null) own.set(t.id, amount);
  }
  const resolved = resolveTargets(types, own);
  const names = new Map(types.map((t) => [t.id, t.name]));

  return (
    <div id="targets" className="mt-6 scroll-mt-4">
      <p className="font-semibold">Required amount by account type</p>
      <p id="targets-hint" className={cn("mt-1 text-fg-muted", TYPE.small)}>
        Leave one empty to use the account type it builds on. Enter 0 to ask
        nothing of a type, even when the type it builds on asks for something. A
        type with nothing required and nothing to build on doesn&apos;t owe this
        requirement.
      </p>
      {types.length > 0 && (
        <ul className="mt-2 overflow-hidden rounded-md border border-border-default">
          {types.map((t, i) => {
            const row = resolved[i]!;
            const value = typed[t.id] ?? "";
            const id = `target-${t.id}`;
            const error = errors[t.id];
            const inherited =
              !value.trim() && row.fromAccountTypeId ? row.amount : null;
            const amount = read(t.id);
            // The amount its own takes the place of.
            const parent = t.buildsOnId
              ? (resolved[types.findIndex((o) => o.id === t.buildsOnId)]
                  ?.amount ?? null)
              : null;
            const overrides =
              amount !== null && parent !== null && amount !== parent
                ? parent
                : null;
            const reading = error
              ? null
              : amount === 0
                ? "0 required"
                : amount !== null
                  ? kind === "hours"
                    ? durationInWords(amount)
                    : null
                  : inherited !== null
                    ? `Same as ${names.get(row.fromAccountTypeId!)}`
                    : null;
            return (
              <li
                key={t.id}
                className="flex flex-wrap items-start gap-4 border-t border-border-muted px-4 py-3 first:border-0"
              >
                <div className="min-w-20 flex-1 pt-2 lg:pt-1.5">
                  <label htmlFor={id} className={cn("block", TYPE.itemTitle)}>
                    {t.name}
                  </label>
                  {t.buildsOnId && names.has(t.buildsOnId) && (
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      Builds on {names.get(t.buildsOnId)}
                      {overrides !== null &&
                        ` · overrides its ${amountFigure(kind, overrides)}`}
                    </span>
                  )}
                  {row.amount === null && (
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      Doesn&apos;t owe it
                    </span>
                  )}
                </div>
                <div
                  className={
                    kind === "hours"
                      ? "w-[120px]"
                      : // Words under the amount wrap instead of moving it.
                        "max-w-[calc(100%-6rem)] min-w-min"
                  }
                >
                  <div className="flex items-center gap-2">
                    <label
                      className={cn(
                        fieldTap,
                        kind === "hours" ? "w-[120px]" : "w-[72px]",
                      )}
                    >
                      <input
                        id={id}
                        value={value}
                        onChange={(e) => onChange(t.id, e.target.value)}
                        inputMode={kind === "hours" ? "decimal" : "numeric"}
                        autoComplete="off"
                        maxLength={40}
                        placeholder={
                          inherited !== null
                            ? amountText(kind, inherited)
                            : undefined
                        }
                        aria-invalid={error ? true : undefined}
                        aria-describedby={
                          [
                            "targets-hint",
                            error ? `${id}-error` : reading && `${id}-below`,
                          ]
                            .filter(Boolean)
                            .join(" ") || undefined
                        }
                        className={fieldClass(error)}
                      />
                    </label>
                    {kind === "percentage" && <span aria-hidden>%</span>}
                  </div>
                  {reading && (
                    <p
                      id={`${id}-below`}
                      className={cn("mt-1 text-fg-muted", TYPE.small)}
                    >
                      {reading}
                    </p>
                  )}
                </div>
                {/* Across the row, up to the field's right edge: under the
                    field alone it would wrap to several lines. */}
                {error && (
                  <div className="-mt-4 flex w-full justify-end">
                    <FieldError id={`${id}-error`}>{error}</FieldError>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
        Required amounts come only from account types and adjustments for one
        member. Groups and positions don&apos;t add requirements.
      </p>
    </div>
  );
}

/** "9 more will be behind.", "4 fewer will be behind.", or nothing. */
const behindWords = (more: number) =>
  more === 0
    ? ""
    : ` ${Math.abs(more)} ${more > 0 ? "more" : "fewer"} will be behind.`;

/** What a new cap changes: "The cap goes from 5h to 2h. That changes …". */
export function capWords(
  cap: NonNullable<TargetChange["cap"]>,
  kind: Kind,
): string {
  const { from, to, members } = cap;
  const goes =
    to === null
      ? `All credit added by hand will count, not only the first ${capFigure(kind, from!)}.`
      : from === null
        ? `Credit added by hand will count up to ${capFigure(kind, to)} a member. Until now it all counted.`
        : `The cap goes from ${capFigure(kind, from)} to ${capFigure(kind, to)}.`;
  return `${goes} That changes what counts for ${members} ${members === 1 ? "member" : "members"}.`;
}

/** What an adjustment made while it was counted this way is in. */
const UNITS: Record<Kind, string> = {
  hours: "hours",
  // Placeholder copy, not yet worded by the designer: only hours are.
  count: "counts",
  percentage: "percentages",
  counter: "counts",
};

/**
 * What a save changes, before it's saved: "Save new required amounts?", with
 * who owes something else, or a question about the cap when only it changes.
 */
function SaveAmounts({
  change,
  name,
  kind,
  saving,
  onSave,
  onCancel,
}: {
  change: TargetChange | null;
  name: string;
  kind: Kind;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  const [showNames, setShowNames] = useState(false);
  const n = change?.members ?? 0;
  const onlyCap = n === 0;
  const capGoes = change?.cap?.to === null;
  // A 0 has no unit: "15h → 0, Met", since nothing is asked of them then.
  const figure = (amount: number | null, unit: Kind) =>
    amount === null ? "–" : amount === 0 ? "0" : amountFigure(unit, amount);
  // Each changed type somebody has, then the types that follow it.
  const rows = (change?.changes ?? []).flatMap((c) =>
    [
      { name: c.name, count: c.members.length },
      { name: `Types that build on ${c.name}`, count: c.following.length },
    ]
      .filter((row) => row.count > 0)
      .map((row) => ({ ...row, from: c.owedFrom, to: c.owedTo })),
  );
  const everyone = change
    ? change.changes
        .flatMap((c) => [...c.members, ...c.following])
        .concat(change.unadjusted ?? [])
        .sort((a, b) => a.name.localeCompare(b.name))
    : [];
  const members = (count: number) =>
    `${count} ${count === 1 ? "member" : "members"}`;
  return (
    <Dialog
      open={change !== null}
      onOpenChange={(open) => {
        if (open || saving) return;
        setShowNames(false);
        onCancel();
      }}
    >
      {change && (
        <DialogContent
          title={
            !onlyCap
              ? "Save new required amounts?"
              : capGoes
                ? "Save without a cap?"
                : "Save the new cap?"
          }
          description={
            [
              !onlyCap &&
                `This changes what ${members(n)} ${n === 1 ? "owes" : "owe"} for ${name} this term.`,
              change.cap && capWords(change.cap, kind),
            ]
              .filter(Boolean)
              .join(" ") +
            behindWords(change.moreBehind ?? 0) +
            " Nobody is notified."
          }
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button variant="primary" busy={saving} onClick={onSave}>
                {!onlyCap
                  ? "Save new amounts"
                  : capGoes
                    ? "Save without a cap"
                    : "Save new cap"}
              </Button>
            </>
          }
        >
          <KeptNotice thing="requirement" className="mb-3" />
          {change.wasKind && (change.unadjusted?.length ?? 0) > 0 && (
            <p className="mb-3">
              Adjustments for one member are removed, because they were in{" "}
              {UNITS[change.wasKind]}.
            </p>
          )}
          {!onlyCap && (
            <div className="overflow-hidden rounded-md border border-border-default">
              <ul>
                {rows.map((row) => (
                  <li
                    key={row.name}
                    className="flex items-baseline gap-2 border-t border-border-muted px-4 py-2 first:border-0"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="font-semibold">{row.name}</span>{" "}
                      <span className="tabular-nums">
                        {figure(row.from, change.wasKind ?? kind)} →{" "}
                        {figure(row.to, kind)}
                        {row.to === 0 && ", Met"}
                      </span>
                    </span>
                    <span className={cn("text-fg-muted", TYPE.small)}>
                      {members(row.count)}
                    </span>
                  </li>
                ))}
                {(change.unadjusted?.length ?? 0) > 0 && (
                  <li className="flex items-baseline gap-2 border-t border-border-muted px-4 py-2 first:border-0">
                    <span className="min-w-0 flex-1 font-semibold">
                      Adjustments removed
                    </span>
                    <span className={cn("text-fg-muted", TYPE.small)}>
                      {members(change.unadjusted!.length)}
                    </span>
                  </li>
                )}
              </ul>
              <div className="border-t border-border-muted px-4 py-2">
                {showNames ? (
                  <ul className="max-h-[240px] overflow-y-auto">
                    {everyone.map((m) => (
                      <li key={m.id} className="flex items-center gap-2 py-1">
                        <MemberAvatar initials={m.initials} size={24} />
                        {m.name}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowNames(true)}
                    className="min-h-11 text-link underline-offset-2 hover:underline md:min-h-0"
                  >
                    Show the {members(n)}
                  </button>
                )}
              </div>
            </div>
          )}
          {!onlyCap && change.keepOwn && (
            <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
              {change.keepOwn === 1
                ? "1 adjusted member keeps their own amount."
                : `${change.keepOwn} adjusted members keep their own amount.`}
            </p>
          )}
        </DialogContent>
      )}
    </Dialog>
  );
}
