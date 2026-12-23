"use client";

import { useRouter } from "next/navigation";
import { startTransition, useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Field, fieldClass } from "@/components/ui/field";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { saidKeptFirst } from "@/lib/kept-first";
import { within15s } from "@/lib/utils";
import { useOnLeave } from "@/lib/use-on-leave";
import { add } from "../actions";
import { FormButtons } from "../form-buttons";

// Placeholder copy throughout this form (hints, messages, the toast), not yet
// worded by the designer.

type Fields = {
  firstName: string;
  lastName: string;
  email: string;
  accountTypeId: string;
};
type Errors = Partial<Record<keyof Fields, string>>;

function check(f: Fields): Errors {
  const errors: Errors = {};
  if (!f.firstName.trim()) errors.firstName = "Enter their first name.";
  if (!f.lastName.trim()) errors.lastName = "Enter their last name.";
  if (!f.accountTypeId) errors.accountTypeId = "Choose their status.";
  return errors;
}

const EMPTY: Fields = {
  firstName: "",
  lastName: "",
  email: "",
  accountTypeId: "",
};

export const AddMemberForm = startsAfresh(OpenAddMemberForm);

function OpenAddMemberForm({
  statuses,
  term,
}: {
  statuses: { id: string; name: string }[];
  /** This term's name, or null when the chapter has no term yet. */
  term: string | null;
}) {
  const router = useRouter();
  const [fields, setFields] = useState<Fields>(EMPTY);
  const [errors, setErrors] = useState<Errors>({});
  const [refused, setRefused] = useState<string | null>(null);
  const focusRefused = useRefusedField();
  const [checked, setChecked] = useState(false);
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: fields,
    saving,
  });
  // Saved and gone back to, it's ready to be saved again.
  useOnLeave(() => setSaving(false));
  // One id for this form, so a double submit or a retry adds one member.
  const [id, setId] = useState(() => crypto.randomUUID());
  const set = (key: keyof Fields) => (value: string) => {
    const next = { ...fields, [key]: value };
    setFields(next);
    // Fields already shown as wrong are checked again as they change.
    if (checked) setErrors((e) => ({ ...check(next), email: e.email }));
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = check(fields);
    setChecked(true);
    setErrors(found);
    setRefused(null);
    const first = (["firstName", "lastName", "accountTypeId"] as const).find(
      (k) => found[k],
    );
    if (first) {
      focusField(first);
      return;
    }
    setSaving(true);
    try {
      const result = await within15s(add({ id, ...fields }));
      if (result.ok) {
        if (
          !saidKeptFirst(result, {
            label: "Edit",
            onClick: () => router.push(`/members/manage/${id}`),
          })
        ) {
          toast.success("Member added.");
        }
        leaving.saved(EMPTY);
        // Gone back to, it's empty, with a new id, for the next member.
        startTransition(() => {
          setFields(EMPTY);
          setChecked(false);
          setId(crypto.randomUUID());
          router.push(`/members/${result.data.id}`);
        });
        return;
      }
      if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setErrors({
          firstName: f.firstName?.[0],
          lastName: f.lastName?.[0],
          email: f.email?.[0],
          accountTypeId: f.accountTypeId?.[0],
        });
        setRefused(refusalOf(result));
        if (refusalOf(result)) window.scrollTo({ top: 0 });
        const wrong = (
          ["firstName", "lastName", "email", "accountTypeId"] as const
        ).filter((k) => f[k]);
        focusRefused(...(wrong.length ? wrong : ["refused"]));
      } else {
        throw new Error(result.error);
      }
    } catch {
      // The error toast names the action that failed and says to try again.
      toast.error("Couldn't add the member. Try again.");
    }
    setSaving(false);
  }

  return (
    <form onSubmit={save} noValidate className="pb-17.25 lg:pb-0">
      {leaving.question}
      {/* Placeholder copy. Saving needs JavaScript, so say so instead of
          letting the button do nothing. */}
      <noscript>
        <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
          Adding a member needs JavaScript. Turn it on in your browser to add
          them.
        </p>
      </noscript>
      <RefusalFlash id="refused" className="mb-4">
        {refused}
      </RefusalFlash>
      <div className="flex flex-col gap-4">
        <Field id="firstName" label="First name" error={errors.firstName}>
          {(props) => (
            <input
              {...props}
              value={fields.firstName}
              onChange={(e) => set("firstName")(e.target.value)}
              autoComplete="off"
              className={fieldClass(errors.firstName)}
            />
          )}
        </Field>
        <Field id="lastName" label="Last name" error={errors.lastName}>
          {(props) => (
            <input
              {...props}
              value={fields.lastName}
              onChange={(e) => set("lastName")(e.target.value)}
              autoComplete="off"
              className={fieldClass(errors.lastName)}
            />
          )}
        </Field>
        <Field
          id="email"
          label="Email"
          optional
          hint="Leave it empty if they don't have one yet."
          error={errors.email}
        >
          {(props) => (
            <input
              {...props}
              type="email"
              value={fields.email}
              onChange={(e) => set("email")(e.target.value)}
              autoComplete="off"
              className={fieldClass(errors.email)}
            />
          )}
        </Field>
        <Field
          id="accountTypeId"
          label="Status"
          hint={term ? `Their status for ${term}.` : undefined}
          error={errors.accountTypeId}
        >
          {(props) => (
            <select
              {...props}
              value={fields.accountTypeId}
              onChange={(e) => set("accountTypeId")(e.target.value)}
              className={fieldClass(errors.accountTypeId)}
            >
              <option value="">Choose a status</option>
              {statuses.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <FormButtons
        submit="Add member"
        busy={saving}
        busyLabel="Adding…"
        onCancel={() => leaving.go("/members")}
      />
    </form>
  );
}
