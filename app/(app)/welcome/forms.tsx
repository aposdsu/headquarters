"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { EarlyForm } from "@/components/early-form";
import { PhoneInput } from "@/components/phone-input";
import { Field, fieldClass } from "@/components/ui/field";
import { PHONE_HELP } from "@/lib/phone";
import { Toaster } from "@/components/ui/toaster";
import { missingAnswer } from "@/lib/missing-answer";
import { cn, noAnswer, within15s } from "@/lib/utils";
import {
  daysIn,
  FieldByKind,
  MONTHS,
  OTHER_PRONOUNS,
  PRONOUNS,
} from "../(shell)/members/field-by-kind";
import { FormButtons } from "../(shell)/members/form-buttons";
import { aboutYou, contact, details } from "./actions";

// The onboarding steps' forms. Each saves its step before moving on, and keeps
// what was typed when it can't.

type Errors = Record<string, string | undefined>;

type Saved =
  | { ok: true; data: { next: number | null } }
  | { ok: false; error: "invalid-input"; fieldErrors: Record<string, string[]> }
  | {
      ok: false;
      error: "not-signed-in" | "forbidden" | "not-found" | "closed";
    };

/** A step's saving: its errors, and on to `nextPath` or the app once it's saved. */
function useStep(nextPath: string) {
  const router = useRouter();
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  const show = (found: Errors) => {
    setErrors(found);
    const first = Object.keys(found).find((id) => found[id]);
    const field = first && document.getElementById(first);
    if (field) {
      // Focus alone can leave it behind a phone's fixed button bar.
      field.scrollIntoView({ block: "center" });
      field.focus({ preventScroll: true });
    }
    return Boolean(first);
  };

  async function save(missing: Errors, action: () => Promise<Saved>) {
    if (busy || show(missing)) return;
    setBusy(true);
    try {
      const result = await within15s(action());
      if (result.ok) {
        // Finished: a full load, into the app.
        if (result.data.next === null) return window.location.replace("/");
        router.push(nextPath);
      } else if (result.error === "invalid-input") {
        show(
          Object.fromEntries(
            Object.entries(result.fieldErrors).map(([k, v]) => [k, v[0]]),
          ),
        );
      } else if (result.error === "not-found") {
        // Finished or moved on elsewhere; open wherever they are now.
        return window.location.replace("/welcome");
      } else {
        toast.error("Couldn't save your details. Try again.");
      }
    } catch (error) {
      toast.error(
        noAnswer(error)
          ? "Couldn't save your details. Check your connection and try again."
          : "Couldn't save your details. Try again.",
      );
    }
    setBusy(false);
  }

  const clear = (id: string) => setErrors((e) => ({ ...e, [id]: undefined }));
  return { errors, clear, busy, save };
}

function StepForm({
  children,
  submit,
  busy,
  back,
  onSubmit,
}: {
  children: ReactNode;
  submit: string;
  busy: boolean;
  /** The previous step; the first has none. */
  back?: string;
  onSubmit: () => void;
}) {
  const router = useRouter();
  return (
    <EarlyForm
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {/* Saving needs JavaScript, so say so instead of letting the button do
          nothing. */}
      <noscript>
        <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
          Joining the app needs JavaScript. Turn it on in your browser to
          continue.
        </p>
      </noscript>
      <div className="flex flex-col gap-4">{children}</div>
      <FormButtons
        bare
        submit={submit}
        busy={busy}
        busyLabel="Saving…"
        onCancel={back ? () => router.push(back) : undefined}
        cancelLabel="Back"
      />
      <Toaster />
    </EarlyForm>
  );
}

/** A required text box's message when it's empty. */
const need = (value: string, message: string) =>
  value.trim() ? undefined : message;

type Member = {
  firstName: string;
  middleName: string;
  lastName: string;
  preferredFirstName: string;
  pronouns: string;
  phone: string;
  email: string;
};

export function AboutForm({ member }: { member: Member }) {
  const { errors, clear, busy, save } = useStep("/welcome/contact");
  const [values, setValues] = useState({
    firstName: member.firstName,
    middleName: member.middleName,
    lastName: member.lastName,
    preferredFirstName: member.preferredFirstName,
  });
  const [pronouns, setPronouns] = useState(member.pronouns);
  const [choice, setChoice] = useState(
    !member.pronouns || PRONOUNS.includes(member.pronouns)
      ? member.pronouns
      : OTHER_PRONOUNS,
  );

  const text = (
    key: keyof typeof values,
    label: string,
    autoComplete: string,
    optional = false,
  ) => (
    <Field id={key} label={label} optional={optional} error={errors[key]}>
      {(props) => (
        <input
          {...props}
          value={values[key]}
          onChange={(e) => {
            setValues((v) => ({ ...v, [key]: e.target.value }));
            clear(key);
          }}
          autoComplete={autoComplete}
          className={fieldClass(errors[key])}
        />
      )}
    </Field>
  );

  return (
    <StepForm
      submit="Add contact details"
      busy={busy}
      onSubmit={() =>
        save(
          {
            firstName: need(values.firstName, "Enter your first name."),
            lastName: need(values.lastName, "Enter your last name."),
          },
          () =>
            aboutYou({
              ...values,
              pronouns: choice === OTHER_PRONOUNS ? pronouns : choice,
            }),
        )
      }
    >
      {text("firstName", "First name", "given-name")}
      {text("middleName", "Middle name", "additional-name", true)}
      {text("lastName", "Last name", "family-name")}
      {text("preferredFirstName", "Preferred first name", "nickname", true)}
      <Field id="pronounChoice" label="Pronouns" optional>
        {(props) => (
          <select
            {...props}
            value={choice}
            onChange={(e) => {
              setChoice(e.target.value);
              // "Something else" starts from an empty box.
              if (PRONOUNS.includes(pronouns)) setPronouns("");
              clear("pronouns");
            }}
            className={fieldClass()}
          >
            <option value="">Choose your pronouns</option>
            {PRONOUNS.map((p) => (
              <option key={p} value={p}>
                {p[0]!.toUpperCase() + p.slice(1)}
              </option>
            ))}
            <option value={OTHER_PRONOUNS}>Something else</option>
          </select>
        )}
      </Field>
      {choice === OTHER_PRONOUNS && (
        <Field id="pronouns" label="Your pronouns" error={errors.pronouns}>
          {(props) => (
            <input
              {...props}
              value={pronouns}
              onChange={(e) => {
                setPronouns(e.target.value);
                clear("pronouns");
              }}
              placeholder="For example, ze/zir"
              autoComplete="off"
              className={fieldClass(errors.pronouns)}
            />
          )}
        </Field>
      )}
    </StepForm>
  );
}

export function ContactForm({
  member,
  whoSees,
  last,
  app,
}: {
  member: Member;
  /** Who sees each, when it isn't every member. */
  whoSees: { phone: string | null; email: string | null };
  /** There's no chapter step after this one. */
  last: boolean;
  /** The app's name, from the chapter's settings. */
  app: string;
}) {
  const { errors, clear, busy, save } = useStep("/welcome/details");
  const [phone, setPhone] = useState(member.phone);
  return (
    <StepForm
      submit={last ? `Go to ${app}` : "Add chapter details"}
      busy={busy}
      back="/welcome/about"
      onSubmit={() =>
        save(
          {
            phone: need(phone, "Enter your phone number."),
          },
          () => contact({ phone }),
        )
      }
    >
      <Field
        id="phone"
        label="Phone"
        hint={`${whoSees.phone ?? "Every member can see it"}.`}
        error={errors.phone}
        below={PHONE_HELP}
      >
        {(props) => (
          <PhoneInput
            {...props}
            value={phone}
            onChange={(value) => {
              setPhone(value);
              clear("phone");
            }}
            className={fieldClass(errors.phone)}
          />
        )}
      </Field>
      <Field
        id="email"
        label="Email"
        hint={`You sign in with this${whoSees.email ? `. ${whoSees.email}` : ", and every member can see it"}. You can change it later in Settings, under Account.`}
      >
        {(props) => (
          <input
            {...props}
            type="email"
            value={member.email}
            disabled
            className={cn(fieldClass(), "bg-canvas-subtle")}
          />
        )}
      </Field>
    </StepForm>
  );
}

type DetailField = {
  id: string;
  key: string | null;
  name: string;
  kind: "short-text" | "paragraph" | "date" | "choice";
  options: string[];
  value: string;
};

export function DetailsForm({
  fields,
  app,
}: {
  fields: DetailField[];
  /** The app's name, from the chapter's settings. */
  app: string;
}) {
  const { errors, clear, busy, save } = useStep("/");
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.id, f.value])),
  );
  const birthday = fields.find((f) => f.key === "birthday");
  const [month, setMonth] = useState(
    birthday?.value ? String(Number(birthday.value.slice(0, 2))) : "",
  );
  const [day, setDay] = useState(
    birthday?.value ? String(Number(birthday.value.slice(3))) : "",
  );

  function submit() {
    const answers = { ...values };
    if (birthday) {
      answers[birthday.id] =
        month && day ? `${month.padStart(2, "0")}-${day.padStart(2, "0")}` : "";
    }
    const missing = Object.fromEntries(
      fields.map((f) => [f.id, need(answers[f.id] ?? "", missingAnswer(f))]),
    );
    save(missing, () => details({ answers }));
  }

  return (
    <StepForm
      submit={`Go to ${app}`}
      busy={busy}
      back="/welcome/contact"
      onSubmit={submit}
    >
      {fields.map((f) =>
        f === birthday ? (
          <fieldset key={f.id}>
            <legend className="mb-2 font-semibold">{f.name}</legend>
            <div className="flex gap-2">
              <div className="flex-1">
                {/* The month holds the field's id, for focus and its error. */}
                <Field id={f.id} label="Month" error={errors[f.id]}>
                  {(props) => (
                    <select
                      {...props}
                      value={month}
                      onChange={(e) => {
                        setMonth(e.target.value);
                        clear(f.id);
                      }}
                      className={fieldClass(errors[f.id])}
                    >
                      <option value="">Month</option>
                      {MONTHS.map((m, i) => (
                        <option key={m} value={String(i + 1)}>
                          {m}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              </div>
              <div className="w-28">
                <Field id={`${f.id}-day`} label="Day">
                  {(props) => (
                    <select
                      {...props}
                      value={day}
                      onChange={(e) => {
                        setDay(e.target.value);
                        clear(f.id);
                      }}
                      className={fieldClass(errors[f.id])}
                    >
                      <option value="">Day</option>
                      {Array.from({ length: daysIn(month) }, (_, i) => (
                        <option key={i} value={String(i + 1)}>
                          {i + 1}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              </div>
            </div>
          </fieldset>
        ) : (
          <Field key={f.id} id={f.id} label={f.name} error={errors[f.id]}>
            {(props) => (
              <FieldByKind
                field={f}
                props={props}
                value={values[f.id] ?? ""}
                error={errors[f.id]}
                onChange={(value) => {
                  setValues((v) => ({ ...v, [f.id]: value }));
                  clear(f.id);
                }}
              />
            )}
          </Field>
        ),
      )}
    </StepForm>
  );
}
