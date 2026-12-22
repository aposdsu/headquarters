"use client";

import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button, buttonClass } from "@/components/ui/button";
import { cn, within15s } from "@/lib/utils";
import { builtOnChain, type AccountTypeRow } from "@/server/account-types";
import { addAccountType, changeAccountType } from "../../actions";
import { DeleteAccountTypeDialog } from "./delete-dialog";

// The account type form, a form page.

type Errors = Partial<
  Record<"name" | "pluralName" | "buildsOnId" | "form", string>
>;

const LIST = "/settings/chapter/account-types";

const joinNames = (names: string[]) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export function AccountTypeForm({
  editing,
  types,
  rosterOn = false,
}: {
  editing: AccountTypeRow | null;
  types: AccountTypeRow[];
  /** The Members page is on, so a refused delete can link to its tab. */
  rosterOn?: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState(editing?.name ?? "");
  const [pluralName, setPluralName] = useState(editing?.pluralName ?? "");
  const [buildsOnId, setBuildsOnId] = useState(editing?.buildsOnId ?? "");
  // A new id each time the form opens, so a double submit adds one type.
  const [id] = useState(() => editing?.id ?? crypto.randomUUID());
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const others = types.filter((t) => t.id !== editing?.id);
  const chosen = others.find((t) => t.id === buildsOnId);
  const chain = chosen ? [chosen.name, ...builtOnChain(types, chosen.id)] : [];

  function check(): Errors {
    const found: Errors = {};
    // Only the taken-name and loop messages have approved wording; the rest is
    // placeholder copy, not yet worded by the designer.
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

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = check();
    setErrors(found);
    const first = (["name", "pluralName"] as const).find((k) => found[k]);
    if (first) {
      document.getElementById(first)?.focus();
      return;
    }
    setSaving(true);
    try {
      const input = {
        id,
        name: name.trim(),
        pluralName: pluralName.trim(),
        buildsOnId: buildsOnId || null,
      };
      const result = await within15s(
        editing ? changeAccountType(input) : addAccountType(input),
      );
      if (result.ok) {
        toast.success("Saved.");
        router.push(LIST);
      } else if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        const next: Errors = {
          name: f.name?.[0],
          pluralName: f.pluralName?.[0],
          buildsOnId: f.buildsOnId?.[0],
        };
        setErrors(next);
        const bad = (["name", "pluralName", "buildsOnId"] as const).find(
          (k) => next[k],
        );
        if (bad) document.getElementById(bad)?.focus();
        else setErrors({ form: "Couldn't save the account type. Try again." });
      } else if (result.error === "not-found" && editing) {
        setErrors({
          form: "This account type, or the one it builds on, was deleted. Go back to the list.",
        });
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
        {saving ? "Saving…" : editing ? "Save changes" : "Create account type"}
      </Button>
      <Link
        href={LIST}
        aria-disabled={saving}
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
    <form onSubmit={save} noValidate className="pb-[69px] lg:pb-0">
      {errors.form && (
        <div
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
          hint="Members of this type also get every role given to the type it builds on."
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
            Also gets roles given to {joinNames(chain)}.
          </p>
        )}
      </div>

      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
      >
        {buttons(true)}
      </div>

      {editing && (
        <div className="mt-8">
          <Button variant="danger-outline" onClick={() => setDeleting(true)}>
            Delete account type…
          </Button>
          <DeleteAccountTypeDialog
            type={deleting ? editing : null}
            types={types}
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
    "h-9 w-full rounded-md border bg-canvas px-3 text-base leading-6 md:h-10 lg:h-8 lg:text-sm lg:leading-5",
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
