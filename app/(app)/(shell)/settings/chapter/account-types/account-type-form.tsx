"use client";

import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { startsAfresh, useStartOver } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { useAddressCheck } from "@/components/address-check";
import { Button, buttonClass } from "@/components/ui/button";
import { refusalOf } from "@/components/refusal";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { saidKeptFirst } from "@/lib/kept-first";
import { cn, within15s } from "@/lib/utils";
import {
  builtOnChain,
  type AccountTypeRow,
  type GivenToType,
} from "@/server/account-types";
import type { ActionResult } from "@/server/actions/define";
import {
  addAccountType,
  changeAccountType,
  previewBuildsOn,
} from "../../actions";
import { type Asking, BuildsOnDialog } from "./builds-on-dialog";
import { DeleteAccountTypeDialog } from "./delete-dialog";

// The account type form, a form page.

type Errors = Partial<
  Record<"name" | "pluralName" | "buildsOnId" | "form", string>
>;

const LIST = "/settings/chapter/account-types";
const FAILED = "Couldn't save the account type. Try again.";

const joinNames = (names: string[]) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export const AccountTypeForm = startsAfresh(OpenAccountTypeForm);

function OpenAccountTypeForm({
  editing,
  types,
  given = {},
  rosterOn = false,
}: {
  editing: AccountTypeRow | null;
  types: AccountTypeRow[];
  /** What each type was given, which deleting it takes away. */
  given?: Record<string, GivenToType>;
  /** The Members page is on, so a refused delete can link to its tab. */
  rosterOn?: boolean;
}) {
  const router = useRouter();
  const startOver = useStartOver();
  const [name, setName] = useState(editing?.name ?? "");
  const [pluralName, setPluralName] = useState(editing?.pluralName ?? "");
  const [buildsOnId, setBuildsOnId] = useState(editing?.buildsOnId ?? "");
  // A new id each time the form opens, so a double submit adds one type.
  const [id] = useState(() => editing?.id ?? crypto.randomUUID());
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: [name.trim(), pluralName.trim(), buildsOnId],
    showsSaved: !!editing,
    saving,
  });
  const [checking, setChecking] = useState(false);
  // What the change to "Builds on" would do, while the form asks about it.
  const [asking, setAsking] = useState<Asking | null>(null);
  const [deleting, setDeleting] = useState(false);

  const others = types.filter((t) => t.id !== editing?.id);
  const chosen = others.find((t) => t.id === buildsOnId);
  const builtOn = chosen ? builtOnChain(types, chosen.id) : [];
  // A choice that leads back to this type is a loop: it can't be saved, so it
  // gives nothing.
  const loops = editing !== null && builtOn.includes(editing.name);
  const chain = chosen && !loops ? [chosen.name, ...builtOn] : [];

  function check(): Errors {
    const found: Errors = {};
    if (!name.trim()) found.name = "Enter the account type's name.";
    else if (name.trim().length > 40) {
      found.name = "Keep the name to 40 characters or fewer.";
    }
    if (!pluralName.trim())
      found.pluralName = "Enter the name for more than one.";
    else if (pluralName.trim().length > 40) {
      found.pluralName = "Keep the name to 40 characters or fewer.";
    }
    return found;
  }

  const input = {
    id,
    name: name.trim(),
    pluralName: pluralName.trim(),
    buildsOnId: buildsOnId || null,
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving || checking) return;
    const found = check();
    setErrors(found);
    const first = (["name", "pluralName"] as const).find((k) => found[k]);
    if (first) {
      focusField(first);
      return;
    }
    // It changes what the type's members get, so it asks first when there are any.
    if (editing && input.buildsOnId !== editing.buildsOnId) {
      setChecking(true);
      try {
        const result = await within15s(previewBuildsOn(input), { read: true });
        if (!result.ok) return refused(result);
        if (result.data.members > 0) {
          return setAsking({
            name: editing.name,
            pluralName: editing.pluralName || editing.name,
            from: editing.buildsOnName,
            to: chosen?.name ?? null,
            change: result.data,
          });
        }
      } catch {
        return failed();
      } finally {
        setChecking(false);
      }
    }
    await save();
  }

  const { withCheck, question } = useAddressCheck();
  const focusRefused = useRefusedField();

  async function save() {
    setSaving(true);
    try {
      const result = await withCheck((checked) =>
        within15s(
          editing ? changeAccountType(input, checked) : addAccountType(input),
        ),
      );
      if (!result) return;
      if (!result.ok) return refused(result);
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
        router.push(LIST);
      });
    } catch {
      failed();
    } finally {
      setSaving(false);
    }
  }

  const failed = () => {
    toast.error(FAILED);
  };

  /** Shows why it can't be saved on the form, or throws when it isn't something to fix there. */
  function refused(result: Extract<ActionResult<unknown>, { ok: false }>) {
    if (result.error === "invalid-input") {
      const f = result.fieldErrors;
      const next: Errors = {
        name: f.name?.[0],
        pluralName: f.pluralName?.[0],
        buildsOnId: f.buildsOnId?.[0],
      };
      const bad = (["name", "pluralName", "buildsOnId"] as const).find(
        (k) => next[k],
      );
      setErrors(bad ? next : { form: refusalOf(result) ?? FAILED });
      if (bad) focusRefused(bad);
    } else if (result.error === "not-found" && editing) {
      setErrors({
        form: "This account type, or the one it builds on, was deleted. Go back to the list.",
      });
    } else {
      throw new Error(result.error);
    }
    setAsking(null);
  }

  const buttons = (bar: boolean) => (
    <>
      <Button
        type="submit"
        variant="primary"
        size={bar ? "bar" : "control"}
        busy={saving || checking}
        className={bar ? "flex-1 md:flex-none" : undefined}
      >
        {saving ? "Saving…" : editing ? "Save changes" : "Create account type"}
      </Button>
      <Link
        href={LIST}
        aria-disabled={saving || checking}
        className={buttonClass(
          bar ? "invisible" : "default",
          bar ? "bar" : "control",
        )}
      >
        Cancel
      </Link>
    </>
  );

  return (
    <form onSubmit={submit} noValidate className="pb-17.25 lg:pb-0">
      {leaving.question}
      {question}
      {errors.form && (
        <div
          role="alert"
          className="mb-4 flex gap-2 rounded-md border border-danger-border bg-danger-muted px-4 py-3"
        >
          <CircleAlert
            aria-hidden
            className="mt-0.5 size-4 shrink-0 text-danger-fg"
          />
          <span className="whitespace-pre-line">{errors.form}</span>
        </div>
      )}
      <div className="flex flex-col gap-4">
        <Field id="name" label="Name" error={errors.name}>
          {(props) => (
            <input
              {...props}
              value={name}
              placeholder="Active"
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
              className={field(errors.name)}
            />
          )}
        </Field>
        <Field
          id="pluralName"
          label="Name for more than one"
          hint="For the roster's tabs."
          error={errors.pluralName}
        >
          {(props) => (
            <input
              {...props}
              value={pluralName}
              placeholder="Actives"
              onChange={(e) => setPluralName(e.target.value)}
              autoComplete="off"
              className={field(errors.pluralName)}
            />
          )}
        </Field>
        <Field
          id="buildsOnId"
          label="Builds on"
          hint="Gets everything the type it builds on has. You can change an amount for this type, but nothing can be taken away."
          error={errors.buildsOnId}
        >
          {(props) => (
            <select
              {...props}
              value={buildsOnId}
              onChange={(e) => {
                setBuildsOnId(e.target.value);
                setErrors((x) => ({ ...x, buildsOnId: undefined }));
              }}
              className={cn(field(errors.buildsOnId), "md:w-80")}
            >
              <option value="">Nothing</option>
              {others.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {chain.length > 0 && (
          <p className={cn("-mt-2 text-fg-muted", small)}>
            Also gets everything set for {joinNames(chain)}:{" "}
            {chain.length > 1 ? "their" : "its"} roles, required amounts, dues
            amounts, and what&apos;s meant for{" "}
            {chain.length > 1 ? "them" : "it"}, like announcements, tasks,
            events and calendars.
          </p>
        )}
      </div>

      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
      >
        {buttons(true)}
      </div>

      <BuildsOnDialog
        asking={asking}
        saving={saving}
        onCancel={() => setAsking(null)}
        onConfirm={() => void save()}
      />

      {editing && (
        <div className="mt-8">
          <Button variant="danger-outline" onClick={() => setDeleting(true)}>
            Delete account type…
          </Button>
          <DeleteAccountTypeDialog
            type={deleting ? editing : null}
            types={types}
            given={given}
            rosterOn={rosterOn}
            onClose={() => setDeleting(false)}
            onDeleted={() => router.push(LIST)}
          />
        </div>
      )}
    </form>
  );
}

const field = (error?: string) =>
  cn(
    "h-9 w-full max-w-full rounded-md border bg-canvas px-3 text-base leading-6 md:h-10 lg:h-8 lg:text-sm lg:leading-5",
    error ? "border-danger-fg" : "border-border-field",
  );

const small =
  "text-[0.8125rem] leading-4.5 md:text-sm md:leading-5 lg:text-xs lg:leading-4.5";

/** A label, its hint, the control and its error. */
function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  children: (props: {
    id: string;
    "aria-describedby"?: string;
    "aria-invalid"?: true;
  }) => ReactNode;
}) {
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`]
    .filter(Boolean)
    .join(" ");
  return (
    <div>
      <label htmlFor={id} className="block font-semibold">
        {label}
      </label>
      {hint && (
        <p id={`${id}-hint`} className={cn("mt-1 text-fg-muted", small)}>
          {hint}
        </p>
      )}
      <div className="mt-2">
        {children({
          id,
          "aria-describedby": describedBy || undefined,
          "aria-invalid": error ? true : undefined,
        })}
      </div>
      {error && (
        <p
          id={`${id}-error`}
          className={cn("mt-1 flex gap-1 text-danger-fg", small)}
        >
          <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
          {error}
        </p>
      )}
    </div>
  );
}
