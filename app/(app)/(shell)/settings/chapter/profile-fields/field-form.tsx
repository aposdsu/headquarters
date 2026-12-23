"use client";

import { CircleAlert, Plus, Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { startsAfresh, useStartOver } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { useRefusedSave } from "@/components/refused-save";
import { useKeptRows } from "@/components/signed-out/use-kept-rows";
import { Button, buttonClass } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { saidKeptFirst } from "@/lib/kept-first";
import { keySaved } from "@/lib/kept-rows";
import { cn, within15s } from "@/lib/utils";
import type { Choices } from "@/server/free-time";
import type {
  Audience,
  ProfileField,
  Visibility,
} from "@/server/profile-fields";
import { addField, editField } from "../../actions";
import { DeleteFieldDialog } from "./delete-dialog";
import { KIND_LABEL, LIST, type FieldRow } from "./rows";

// A profile field's form, a form page. On a built-in field the name and kind
// are read only; on Name nothing can change.

type Errors = Partial<Record<"name" | "options" | "audience" | "form", string>>;

const NO_AUDIENCE: Audience = {
  accountTypeIds: [],
  groupIds: [],
  positionIds: [],
};

/** Built-ins HQ always asks for during onboarding. */
const ALWAYS_ASKED = ["name", "phone", "email"];

export const FieldForm = startsAfresh(OpenFieldForm);

function OpenFieldForm({
  editing,
  choices,
}: {
  editing: FieldRow | null;
  choices: Choices;
}) {
  const router = useRouter();
  const startOver = useStartOver();
  const builtIn = !!editing?.builtIn;
  const locked = editing?.key === "name";
  const importOnly = editing?.whoEdits === "nobody";
  // A new id each time the form opens, so a double submit adds one field.
  const [id] = useState(() => editing?.id ?? crypto.randomUUID());
  const [name, setName] = useState(editing?.name ?? "");
  const [kind, setKind] = useState<ProfileField["kind"]>(
    editing?.kind ?? "short-text",
  );
  const savedOptions =
    editing?.kind === "choice" && !builtIn
      ? keySaved(
          editing.options.map((text) => ({ text })),
          optionName,
        )
      : [];
  const [options, setOptions] = useState<Option[]>(() =>
    savedOptions.length ? savedOptions : [newOption()],
  );
  const [visibility, setVisibility] = useState<Visibility>(
    editing?.visibility ?? "everyone",
  );
  const [audience, setAudience] = useState<Audience>(
    editing?.audience ?? NO_AUDIENCE,
  );
  const [whoDecides, setWhoDecides] = useState(
    editing?.whoDecides ?? "chapter",
  );
  const [whoEdits, setWhoEdits] = useState(
    editing?.whoEdits ?? "member-and-officers",
  );
  const [asked, setAsked] = useState(editing?.askDuringOnboarding ?? false);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: {
      name: name.trim(),
      kind,
      options: options.map((o) => o.text),
      visibility,
      audience: Object.values(audience).map((ids) => [...ids].sort()),
      whoDecides,
      whoEdits,
      asked,
    },
    showsSaved: !!editing,
    saving,
  });
  const { keep, showLatest } = useKeptPage();
  // A new field can't be gone: with nothing there, it's the page.
  const { refuse, clear, why } = useRefusedSave({ record: !!editing });
  const [deleting, setDeleting] = useState(false);
  const focusRefused = useRefusedField();

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!name.trim()) {
      setErrors({ name: "Give the field a name." });
      focusField("name");
      return;
    }
    setSaving(true);
    clear();
    keep();
    try {
      const input = {
        id,
        name: name.trim(),
        kind,
        options: options.map((o) => o.text.trim()),
        visibility,
        audience,
        whoDecides,
        whoEdits,
        askDuringOnboarding: asked,
      };
      const result = await within15s(
        editing ? editField(input) : addField(input),
      );
      if (result.ok) {
        if (
          !saidKeptFirst(result, {
            label: "Edit",
            onClick: () => router.push(`${LIST}/${id}`),
          })
        ) {
          toast.success("Saved.");
        }
        leaving.saved();
        startTransition(() => {
          if (!editing) startOver();
          showLatest();
          router.push(LIST);
        });
        return;
      }
      if (refuse(result)) {
        setErrors({});
      } else if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        const next: Errors = {
          name: f.name?.[0],
          options: f.options?.[0],
          audience: f.audience?.[0],
        };
        const other = Object.entries(f).find(
          ([k]) => !["name", "options", "audience"].includes(k),
        );
        if (other) next.form = other[1][0];
        setErrors(next);
        focusRefused(
          next.name
            ? "name"
            : next.options
              ? options.length
                ? "option-0"
                : "add-option"
              : next.audience
                ? "audience"
                : "refused",
        );
      } else {
        throw new Error(result.error);
      }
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
        {saving ? "Saving…" : editing ? "Save field" : "Add field"}
      </Button>
      <Link
        href={LIST}
        aria-disabled={saving}
        className={buttonClass("invisible", bar ? "bar" : "control")}
      >
        Cancel
      </Link>
    </>
  );

  return (
    <form onSubmit={save} noValidate className="pb-17.25 lg:pb-0">
      {leaving.question}
      <KeptNotice thing={editing ? "field" : undefined} busy={saving} />
      {why}
      {errors.form && (
        <div
          id="refused"
          tabIndex={-1}
          role="alert"
          className="mb-4 flex gap-2 rounded-md border border-danger-border bg-danger-muted px-4 py-3"
        >
          <CircleAlert
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-danger-fg"
          />
          {errors.form}
        </div>
      )}
      <div className="flex flex-col gap-4">
        <Field
          id="name"
          label="Name"
          hint={
            builtIn
              ? "Built into HQ, so it can't be renamed or deleted."
              : undefined
          }
          error={errors.name}
        >
          {(props) => (
            <input
              {...props}
              value={name}
              readOnly={builtIn}
              placeholder="Major"
              onChange={(e) => {
                setName(e.target.value);
                setErrors((x) => ({ ...x, name: undefined }));
              }}
              autoComplete="off"
              className={cn(
                fieldClass(errors.name),
                builtIn && "bg-canvas-subtle",
              )}
            />
          )}
        </Field>

        <Field id="kind" label="Kind">
          {(props) => (
            <select
              {...props}
              value={kind}
              disabled={builtIn}
              onChange={(e) => setKind(e.target.value as ProfileField["kind"])}
              className={cn(fieldClass(), "md:w-80")}
            >
              {Object.entries(KIND_LABEL).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        {kind === "choice" && !builtIn && (
          <Options
            options={options}
            saved={savedOptions}
            onChange={(next) => {
              setOptions(next);
              setErrors((x) => ({ ...x, options: undefined }));
            }}
            error={errors.options}
          />
        )}

        <Field
          id="visibility"
          label="Who can see it"
          hint={locked ? "Every member always sees names." : undefined}
        >
          {(props) => (
            <select
              {...props}
              value={visibility}
              disabled={locked}
              onChange={(e) => {
                setVisibility(e.target.value as Visibility);
                setErrors((x) => ({ ...x, audience: undefined }));
              }}
              className={cn(fieldClass(), "md:w-80")}
            >
              <option value="everyone">Every member</option>
              <option value="some">Only some people…</option>
              <option value="officers">Officers</option>
              <option value="private">Private</option>
            </select>
          )}
        </Field>
        {visibility === "some" && (
          <AudiencePicker
            choices={choices}
            audience={audience}
            onChange={(next) => {
              setAudience(next);
              setErrors((x) => ({ ...x, audience: undefined }));
            }}
            error={errors.audience}
          />
        )}
        <p className={cn("-mt-2 text-fg-muted", TYPE.small)}>
          Officers who manage the roster always see every field, because they
          keep the roster.
        </p>

        <Radios
          legend="Who decides"
          name="whoDecides"
          value={whoDecides}
          disabled={locked}
          onChange={(v) => setWhoDecides(v as typeof whoDecides)}
          options={[
            {
              value: "chapter",
              label: "The chapter",
              detail:
                "Everyone's answer shows to the people chosen above. Use this for what the roster needs, like phone and email.",
            },
            {
              value: "member",
              label: "Each member",
              detail:
                "What's chosen above is where everyone starts. Each member can change who sees their own answer on Edit profile.",
            },
          ]}
        />

        <Radios
          legend="Who can edit it"
          name="whoEdits"
          value={whoEdits}
          disabled={locked || importOnly}
          // Placeholder copy, not yet worded by the designer.
          hint={importOnly ? "Only the APOonline import fills it." : undefined}
          onChange={(v) => setWhoEdits(v as typeof whoEdits)}
          options={[
            { value: "member-and-officers", label: "The member and officers" },
            {
              value: "only-officers",
              label: "Only officers",
              detail: "Officers who manage the roster.",
            },
          ]}
        />

        <CheckboxRow
          checked={asked}
          disabled={locked || ALWAYS_ASKED.includes(editing?.key ?? "")}
          onCheckedChange={setAsked}
          detail={
            ALWAYS_ASKED.includes(editing?.key ?? "")
              ? "HQ always asks for this."
              : "New members fill it in before they reach HQ. Officers see who's missing it in Reports."
          }
        >
          Ask for it during onboarding
        </CheckboxRow>
      </div>

      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
      >
        {buttons(true)}
      </div>

      {editing && !builtIn && (
        <div className="mt-8">
          <Button variant="danger-outline" onClick={() => setDeleting(true)}>
            Delete field…
          </Button>
          <DeleteFieldDialog
            field={deleting ? editing : null}
            onClose={() => setDeleting(false)}
            onDeleted={() => router.push(LIST)}
          />
        </div>
      )}
    </form>
  );
}

type Option = { key: string; text: string };

const newOption = (): Option => ({ key: crypto.randomUUID(), text: "" });

const optionName = (option: { text: string }) =>
  option.text.trim().toLowerCase();

/** A choice field's options: one text field each, with an x to remove it. */
function Options({
  options,
  saved,
  onChange,
  error,
}: {
  options: Option[];
  saved: Option[];
  onChange: (options: Option[]) => void;
  error?: string;
}) {
  const box = useRef<HTMLFieldSetElement>(null);
  useKeptRows(box, {
    label: "Options",
    rows: options,
    saved,
    nameOf: optionName,
    onRestore: onChange,
  });
  return (
    <fieldset ref={box}>
      <legend className="font-semibold">Options</legend>
      <ul className="mt-2 flex flex-col gap-2">
        {options.map((option, i) => (
          <li key={option.key} className="flex items-center gap-2">
            <input
              id={`option-${i}`}
              aria-label={`Option ${i + 1}`}
              aria-invalid={error ? true : undefined}
              aria-describedby={error && "options-error"}
              value={option.text}
              onChange={(e) =>
                onChange(
                  options.map((o) =>
                    o.key === option.key ? { ...o, text: e.target.value } : o,
                  ),
                )
              }
              autoComplete="off"
              className={cn(fieldClass(error), "md:w-80")}
            />
            <Button
              variant="invisible"
              size="icon"
              aria-label={`Remove option ${i + 1}`}
              onClick={() =>
                onChange(options.filter((o) => o.key !== option.key))
              }
            >
              <X aria-hidden />
            </Button>
          </li>
        ))}
      </ul>
      {error && <FieldError id="options-error">{error}</FieldError>}
      <button
        id="add-option"
        type="button"
        aria-describedby={error && "options-error"}
        onClick={() => onChange([...options, newOption()])}
        className="mt-2 inline-flex min-h-11 items-center gap-1 text-link lg:min-h-8"
      >
        <Plus aria-hidden className="size-4" />
        Add option
      </button>
    </fieldset>
  );
}

/** A radio group with a line under each choice. */
function Radios({
  legend,
  name,
  value,
  disabled,
  hint,
  onChange,
  options,
}: {
  legend: string;
  name: string;
  value: string;
  disabled: boolean;
  hint?: string;
  onChange: (value: string) => void;
  options: { value: string; label: string; detail?: string }[];
}) {
  return (
    <fieldset disabled={disabled}>
      <legend className="font-semibold">{legend}</legend>
      {hint && <p className={cn("mt-1 text-fg-muted", TYPE.small)}>{hint}</p>}
      <div className="mt-2 flex flex-col gap-1">
        {options.map((o) => (
          <label
            key={o.value}
            className="flex min-h-11 cursor-pointer items-start gap-2 py-1 lg:min-h-8"
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="mt-1 size-4 shrink-0 accent-accent-emphasis"
            />
            <span>
              {o.label}
              {o.detail && (
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {o.detail}
                </span>
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

type Kind = keyof Audience;
const HEADING: Record<Kind, string> = {
  accountTypeIds: "Account types",
  groupIds: "Groups",
  positionIds: "Positions",
};

/** "Only some people…": account types, groups and positions, choosing several. */
function AudiencePicker({
  choices,
  audience,
  onChange,
  error,
}: {
  choices: Choices;
  audience: Audience;
  onChange: (audience: Audience) => void;
  error?: string;
}) {
  const [search, setSearch] = useState("");
  const items: {
    kind: Kind;
    id: string;
    label: string;
    note?: string;
    /** What it reads once chosen, where its note isn't shown. */
    called?: string;
  }[] = [
    ...choices.accountTypes.map((a) => ({
      kind: "accountTypeIds" as const,
      id: a.id,
      label: a.name,
    })),
    ...choices.groups.map((g) => ({
      kind: "groupIds" as const,
      id: g.id,
      label: g.name,
    })),
    ...choices.positions.map((p) => ({
      kind: "positionIds" as const,
      id: p.id,
      label: p.name,
      note: p.groupName,
      called: p.called,
    })),
  ];
  const isChosen = (i: (typeof items)[number]) =>
    audience[i.kind].includes(i.id);
  const toggle = (i: (typeof items)[number]) =>
    onChange({
      ...audience,
      [i.kind]: isChosen(i)
        ? audience[i.kind].filter((id) => id !== i.id)
        : [...audience[i.kind], i.id],
    });
  const needle = search.trim().toLowerCase();
  const shown = items.filter((i) => i.label.toLowerCase().includes(needle));
  const picked = items.filter(isChosen);

  return (
    <div className="-mt-2 flex flex-col gap-3 rounded-md border border-border-default p-4">
      {picked.length > 0 && (
        <ul aria-label="Chosen" className="flex flex-wrap gap-2">
          {picked.map((i) => (
            <li
              key={`${i.kind}:${i.id}`}
              className="flex items-center gap-1 rounded-full border border-border-default bg-canvas-subtle px-3 py-0.5 text-xs leading-4.5 font-semibold"
            >
              {i.called ?? i.label}
            </li>
          ))}
        </ul>
      )}
      <div className="relative">
        <Search
          aria-hidden
          className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
        />
        <input
          id="audience"
          type="search"
          aria-invalid={error ? true : undefined}
          aria-describedby={error && "audience-error"}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search account types, groups and positions"
          placeholder="Search account types, groups and positions"
          className="h-9 w-full rounded-md border border-border-field bg-canvas pr-3 pl-9 md:h-10 lg:h-8"
        />
      </div>
      <div
        className="max-h-64 overflow-y-auto"
        tabIndex={0}
        role="region"
        aria-label="Choices"
      >
        {shown.length === 0 && (
          <p className="py-2 text-fg-muted">Nothing matches your search.</p>
        )}
        {(Object.keys(HEADING) as Kind[]).map((kind) => {
          const rows = shown.filter((i) => i.kind === kind);
          if (!rows.length) return null;
          return (
            <Group key={kind} legend={HEADING[kind]}>
              {rows.map((i) => (
                <label
                  key={i.id}
                  className="flex min-h-11 items-center gap-2 lg:min-h-8"
                >
                  <input
                    type="checkbox"
                    checked={isChosen(i)}
                    onChange={() => toggle(i)}
                    className="size-4 accent-accent-emphasis"
                  />
                  <span>{i.label}</span>
                  {i.note && (
                    <span className="text-xs text-fg-muted">{i.note}</span>
                  )}
                </label>
              ))}
            </Group>
          );
        })}
      </div>
      {error && <FieldError id="audience-error">{error}</FieldError>}
    </div>
  );
}

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col pb-2">
      <legend className="py-1 text-xs leading-4.5 font-semibold text-fg-muted">
        {legend}
      </legend>
      {children}
    </fieldset>
  );
}
