"use client";

import { useShell } from "@/app/(app)/_shell/nav";
import { Check, ChevronDown, Eye } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { PhoneInput } from "@/components/phone-input";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { useKeptControl } from "@/components/signed-out/use-kept-control";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Field,
  fieldClass,
  type FieldControlProps,
} from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { useRefusedSave } from "@/components/refused-save";
import { useRefusedField } from "@/components/use-refused-field";
import { PHONE_HELP } from "@/lib/phone";
import { cn, within15s, failedText } from "@/lib/utils";
import { useOnLeave } from "@/lib/use-on-leave";
import { saveProfile } from "../../actions";
import {
  daysIn,
  FieldByKind,
  MONTHS,
  OTHER_PRONOUNS as OTHER,
  PRONOUNS,
} from "../../field-by-kind";
import { FormButtons } from "../../form-buttons";
import {
  ChangeSignInEmailDialog,
  type SignInEmail,
} from "../../change-sign-in-email";
import { PhotoField } from "./photo-field";

// Edit profile: the photo, the names, the pronouns (from a short list, or typed
// under "Something else"), the contact fields, then the chapter's details. Beside
// each field the member decides, a select of who sees their answer; beside one
// the chapter decides, a line saying who does.

export type Choice = "everyone" | "some" | "officers" | "only-me";

/** A profile field as Edit profile needs it. */
export type EditField = {
  id: string;
  key: string | null;
  name: string;
  kind: "short-text" | "paragraph" | "date" | "choice";
  options: string[];
  value: string;
  /** The member's choice when they decide, else null. */
  choice: Choice | null;
  /** The chapter's starting choice, or the chapter's decision. */
  visibility: Choice;
  whoDecides: "chapter" | "member";
  /** "only-officers" shows the field disabled to the member. */
  whoEdits: "member-and-officers" | "only-officers" | "nobody";
  editable: boolean;
  /** Who sees a field shown to "some" people ("Actives and PNMs"). */
  audienceName?: string;
};

/** The PNM class, for an officer who may correct it. */
export type PnmClassChoice = {
  /** Null when nobody has corrected it; `termId` null for no class. */
  correction: { termId: string | null } | null;
  /** The class the app has without a correction. */
  workedOut: string | null;
  /** The chapter's terms, newest first. */
  terms: { id: string; name: string }[];
};

/** The select's value for a class the app works out, and for none. */
const BY_HQ = "by-hq";
const NO_CLASS = "none";

/** Their names, as the form has them: the first one refused gets focus. */
const NAMES = [
  "firstName",
  "middleName",
  "lastName",
  "preferredFirstName",
] as const;

/** Built-ins with places of their own on the form; the rest are chapter details. */
const CONTACT = ["phone", "email", "birthday", "birth-year", "home-address"];

export const EditProfileForm = startsAfresh(OpenEditProfileForm);

function OpenEditProfileForm({
  memberId,
  initials,
  name,
  photoUrl,
  firstName,
  isSelf,
  signsIn,
  changer,
  pnmClass,
  names: savedNames,
  fields,
}: {
  memberId: string;
  initials: string;
  name: string;
  photoUrl: string | null;
  /** The member's shown first name, for "Only Jordan" when an officer edits. */
  firstName: string;
  isSelf: boolean;
  /** Their email is also the one they sign in with. */
  signsIn: boolean;
  /** For an officer who may change it: the sign-in email and any waiting change. */
  changer: SignInEmail | null;
  pnmClass: PnmClassChoice | null;
  names: Record<(typeof NAMES)[number], string>;
  fields: EditField[];
}) {
  const { appName } = useShell();
  const router = useRouter();
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const [names, setNames] = useState(savedNames);
  const [changing, setChanging] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(fields.map((f) => [f.id, f.value])),
  );
  const [choices, setChoices] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(
      fields
        .filter((f) => f.whoDecides === "member")
        .map((f) => [f.id, f.choice ?? f.visibility]),
    ),
  );
  const pronounsField = byKey.get("pronouns");
  const savedPronouns = pronounsField?.value ?? "";
  const [pronounChoice, setPronounChoice] = useState(
    !savedPronouns || PRONOUNS.includes(savedPronouns) ? savedPronouns : OTHER,
  );
  const birthdayField = byKey.get("birthday");
  const [month, setMonth] = useState(
    birthdayField?.value ? String(Number(birthdayField.value.slice(0, 2))) : "",
  );
  const [day, setDay] = useState(
    birthdayField?.value ? String(Number(birthdayField.value.slice(3))) : "",
  );
  const correction = pnmClass?.correction;
  const savedClass = correction ? (correction.termId ?? NO_CLASS) : BY_HQ;
  const [chosenClass, setChosenClass] = useState(savedClass);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const focusWrong = useRefusedField();
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: [
      NAMES.map((n) => names[n].trim()),
      values,
      choices,
      pronounChoice,
      month,
      day,
      chosenClass,
    ],
    showsSaved: true,
    saving,
  });
  // Saved and gone back to, it's ready to be saved again.
  useOnLeave(() => setSaving(false));
  const { keep, showLatest } = useKeptPage();
  const { refuse, clear, why } = useRefusedSave({ record: true });

  const setValue = (id: string, value: string) => {
    setValues((v) => ({ ...v, [id]: value }));
    // A field's message goes once the member changes it.
    setErrors((e) => ({ ...e, [id]: undefined }));
  };

  /** Shows what was refused, and goes to the first field with an error. */
  function show(found: Record<string, string | undefined>) {
    setErrors(found);
    const first = fields.find((f) => found[f.id]);
    const id =
      NAMES.find((n) => found[n]) ??
      (first?.key === "birthday"
        ? "birthdayMonth"
        : first?.key === "pronouns" && pronounChoice === OTHER
          ? "pronouns"
          : `field-${first?.id}`);
    focusWrong(id);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (birthdayField && !month !== !day) {
      show({ [birthdayField.id]: "Choose both the month and the day." });
      return;
    }
    const answers: Record<string, string | null> = {};
    for (const f of fields) {
      if (!f.editable || f.key === "email") continue;
      let value = values[f.id] ?? "";
      if (f.key === "pronouns")
        value = pronounChoice === OTHER ? value : pronounChoice;
      if (f.key === "birthday") {
        value =
          month && day
            ? `${month.padStart(2, "0")}-${day.padStart(2, "0")}`
            : "";
      }
      if (value.trim() !== f.value) answers[f.id] = value.trim() || null;
    }
    const visibility = Object.fromEntries(
      fields
        .filter((f) => f.whoDecides === "member")
        .filter((f) => choices[f.id] !== (f.choice ?? f.visibility))
        .map((f) => [f.id, choices[f.id]!]),
    );
    setSaving(true);
    clear();
    keep();
    try {
      const result = await within15s(
        saveProfile({
          memberId,
          // Only the ones they changed, so a page left open doesn't take back
          // someone else's correction.
          ...Object.fromEntries(
            NAMES.filter((n) => names[n].trim() !== savedNames[n]).map((n) => [
              n,
              names[n],
            ]),
          ),
          answers,
          visibility,
          ...(chosenClass !== savedClass && {
            pnmClass:
              chosenClass === BY_HQ
                ? null
                : { termId: chosenClass === NO_CLASS ? null : chosenClass },
          }),
        }),
      );
      if (result.ok) {
        toast.success("Saved.");
        leaving.saved();
        showLatest();
        router.push(`/members/${memberId}`);
        return;
      }
      if (refuse(result)) {
        setErrors({});
      } else if (result.error === "invalid-input") {
        const next = Object.fromEntries(
          Object.entries(result.fieldErrors).map(([k, v]) => [k, v[0]]),
        );
        show(next);
      } else {
        throw new Error(result.error);
      }
    } catch (error) {
      toast.error(
        failedText(
          error,
          isSelf
            ? "Couldn't save your changes."
            : `Couldn't save ${firstName}'s changes.`,
        ),
      );
    }
    setSaving(false);
  }

  /** Who sees the field: the select when the member decides, else the chapter's line. */
  const who = (f: EditField) => {
    if (f.whoDecides === "chapter") {
      return (
        <ChapterDecides
          id={seenById(f)}
          field={f}
          who={isSelf ? "you" : firstName}
        />
      );
    }
    return (
      <WhoSelect
        field={f}
        owner={isSelf ? "your" : `${firstName}'s`}
        onlyLabel={isSelf ? "Only me" : `Only ${firstName}`}
        value={choices[f.id]!}
        onChange={(c) => setChoices((x) => ({ ...x, [f.id]: c }))}
      />
    );
  };

  /** A field with its control, and who sees it beside it (under it on phones). */
  const field = (
    f: EditField | undefined,
    control: (props: FieldControlProps, disabled: boolean) => ReactNode,
    label = f?.name ?? "",
    // Chapter details are labelled by their names alone.
    optional = false,
    // In place of the usual hint, such as the read-only email's.
    hint?: string,
    below?: ReactNode,
  ) => {
    if (!f) return null;
    const disabled = !f.editable;
    return (
      <Field
        key={f.id}
        id={`field-${f.id}`}
        label={label}
        optional={optional && f.editable}
        noteId={f.whoDecides === "chapter" ? seenById(f) : undefined}
        below={below}
        hint={
          hint ??
          (f.whoEdits === "nobody"
            ? "Filled in by the APOonline import."
            : disabled
              ? "Only officers can change this."
              : undefined)
        }
        // Pronouns the member types have their own box, which shows it.
        error={
          f.key === "pronouns" && pronounChoice === OTHER
            ? undefined
            : errors[f.id]
        }
      >
        {(props) => (
          <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
            <div className="min-w-0 flex-1 md:min-w-40">
              {control(props, disabled)}
            </div>
            {/* One width for this column, so the fields' right edges line up. */}
            <div className="shrink-0 md:w-56">{who(f)}</div>
          </div>
        )}
      </Field>
    );
  };

  /** One of their names, and who sees it when that isn't everyone. */
  const nameField = (
    key: (typeof NAMES)[number],
    label: string,
    autoComplete: string,
    extra: { optional?: boolean; hint?: string; isPrivate?: boolean } = {},
  ) => (
    <Field
      id={key}
      label={label}
      optional={extra.optional}
      hint={extra.hint}
      noteId={extra.isPrivate ? `${key}-seen-by` : undefined}
      error={errors[key]}
    >
      {(props) => (
        <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
          <div className="min-w-0 flex-1 md:min-w-40">
            <input
              {...props}
              value={names[key]}
              onChange={(e) => {
                setNames((n) => ({ ...n, [key]: e.target.value }));
                setErrors((x) => ({ ...x, [key]: undefined }));
              }}
              // Someone else's name isn't the one this browser knows.
              autoComplete={isSelf ? autoComplete : "off"}
              className={fieldClass(errors[key])}
            />
          </div>
          {extra.isPrivate && (
            <SeenBy id={`${key}-seen-by`} className="shrink-0 md:w-56">
              Only {isSelf ? "you" : firstName} and officers who manage members
              see this.
            </SeenBy>
          )}
        </div>
      )}
    </Field>
  );

  /** The control for a field by its kind, for field(). */
  const text = (f: EditField) =>
    function control(props: FieldControlProps, disabled: boolean) {
      return (
        <FieldByKind
          field={f}
          props={props}
          value={values[f.id] ?? ""}
          disabled={disabled}
          error={errors[f.id]}
          onChange={(value) => setValue(f.id, value)}
        />
      );
    };

  const details = fields.filter(
    (f) => !f.key || !["name", "pronouns", ...CONTACT].includes(f.key),
  );
  const phone = byKey.get("phone");
  const email = byKey.get("email");
  const year = byKey.get("birth-year");
  const address = byKey.get("home-address");

  return (
    <form onSubmit={save} noValidate className="pb-17.25 lg:pb-0">
      {leaving.question}
      {/* Saving needs JavaScript, so say so instead of letting the button
          do nothing. */}
      <noscript>
        <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
          Editing a profile needs JavaScript. Turn it on in your browser to save
          your changes.
        </p>
      </noscript>
      <KeptNotice thing="member" busy={saving} />
      {why}
      <PhotoField
        memberId={memberId}
        initials={initials}
        name={name}
        isSelf={isSelf}
        photoUrl={photoUrl}
      />
      <Section title="Name">
        {nameField("firstName", "First name", "given-name", {
          // Everyone sees it until a preferred one takes its place.
          isPrivate: names.preferredFirstName.trim() !== "",
        })}
        {nameField("middleName", "Middle name", "additional-name", {
          optional: true,
          isPrivate: true,
        })}
        {nameField("lastName", "Last name", "family-name")}
        {nameField("preferredFirstName", "Preferred first name", "nickname", {
          optional: true,
          hint: `Shown everywhere in ${appName}.`,
        })}

        {field(
          pronounsField,
          (props, disabled) => (
            <select
              {...props}
              value={pronounChoice}
              disabled={disabled}
              onChange={(e) => {
                setPronounChoice(e.target.value);
                setErrors((all) => ({
                  ...all,
                  [pronounsField!.id]: undefined,
                }));
              }}
              className={fieldClass(
                pronounChoice === OTHER ? undefined : errors[pronounsField!.id],
              )}
            >
              <option value="">Choose your pronouns</option>
              {PRONOUNS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
              <option value={OTHER}>Something else</option>
            </select>
          ),
          "Pronouns",
          true,
        )}
        {pronounsField && pronounChoice === OTHER && (
          <Field
            id="pronouns"
            label="Your pronouns"
            error={errors[pronounsField.id]}
          >
            {(props) => (
              <input
                {...props}
                value={values[pronounsField.id] ?? ""}
                disabled={!pronounsField.editable}
                onChange={(e) => setValue(pronounsField.id, e.target.value)}
                placeholder="For example, ze/zir"
                autoComplete="off"
                className={fieldClass(errors[pronounsField.id])}
              />
            )}
          </Field>
        )}
      </Section>

      <Section title="Contact">
        {field(
          phone,
          (props, disabled) => (
            <PhoneInput
              {...props}
              value={values[phone!.id] ?? ""}
              disabled={disabled}
              onChange={(value) => setValue(phone!.id, value)}
              className={fieldClass(errors[phone!.id])}
            />
          ),
          "Phone",
          true,
          undefined,
          phone?.editable ? PHONE_HELP : undefined,
        )}
        {email &&
          // Read only: it's also the sign-in email, changed on its own page
          // or, for an officer, in the Change sign-in email dialog.
          field(
            { ...email, editable: true },
            (props) => (
              <input
                {...props}
                type="email"
                value={values[email.id] ?? ""}
                disabled
                className={cn(fieldClass(), "bg-canvas-subtle")}
              />
            ),
            "Email",
            false,
            isSelf
              ? "Change it in Settings, under Account."
              : signsIn
                ? `${firstName} also signs in with this.`
                : undefined,
            changer && (
              <button
                type="button"
                onClick={() => setChanging(true)}
                className={cn("text-link hover:underline", TYPE.small)}
              >
                Change sign-in email
              </button>
            ),
          )}
        {changer && (
          <ChangeSignInEmailDialog
            open={changing}
            onOpenChange={setChanging}
            memberId={memberId}
            name={name}
            firstName={firstName}
            signIn={changer}
          />
        )}
        {birthdayField && (
          <fieldset>
            <legend className="font-semibold">
              Birthday{" "}
              <span className="font-normal text-fg-muted">(Optional)</span>
            </legend>
            <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
              Month and day.
            </p>
            <div className="mt-2 flex flex-col gap-2 md:flex-row md:flex-wrap md:items-end">
              <div className="flex flex-1 gap-2 md:min-w-60">
                <div className="flex-1">
                  <Field
                    id="birthdayMonth"
                    label="Month"
                    error={errors[birthdayField.id]}
                  >
                    {(props) => (
                      <select
                        {...props}
                        value={month}
                        disabled={!birthdayField.editable}
                        onChange={(e) => {
                          setMonth(e.target.value);
                          setErrors((x) => ({
                            ...x,
                            [birthdayField.id]: undefined,
                          }));
                        }}
                        className={fieldClass(errors[birthdayField.id])}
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
                  <Field id="birthdayDay" label="Day">
                    {(props) => (
                      <select
                        {...props}
                        value={day}
                        disabled={!birthdayField.editable}
                        onChange={(e) => {
                          setDay(e.target.value);
                          setErrors((x) => ({
                            ...x,
                            [birthdayField.id]: undefined,
                          }));
                        }}
                        className={fieldClass(errors[birthdayField.id])}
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
              <div className="shrink-0 md:w-56">{who(birthdayField)}</div>
            </div>
          </fieldset>
        )}
        {field(
          year,
          (props, disabled) => (
            <input
              {...props}
              inputMode="numeric"
              value={values[year!.id] ?? ""}
              disabled={disabled}
              onChange={(e) => setValue(year!.id, e.target.value)}
              autoComplete="bday-year"
              className={fieldClass(errors[year!.id])}
            />
          ),
          undefined,
          true,
        )}
        {address && field(address, text(address), undefined, true)}
      </Section>

      {(details.length > 0 || pnmClass) && (
        <Section title="Chapter details">
          {details.map((f) => field(f, text(f)))}
          {pnmClass && (
            <Field
              id="pnm-class"
              label="PNM class"
              hint="The app works it out from the first term they had a status, or takes it from the import. Choose another one only to correct it."
            >
              {(props) => (
                <select
                  {...props}
                  value={chosenClass}
                  onChange={(e) => setChosenClass(e.target.value)}
                  className={fieldClass()}
                >
                  <option value={BY_HQ}>
                    Worked out by the app ({pnmClass.workedOut ?? "none"})
                  </option>
                  <option value={NO_CLASS}>No PNM class</option>
                  {pnmClass.terms.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
        </Section>
      )}

      <FormButtons
        submit="Save changes"
        busy={saving}
        busyLabel="Saving…"
        onCancel={() => leaving.go(`/members/${memberId}`)}
      />
    </form>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-8 flex flex-col gap-4">
      <h2 className={TYPE.sectionTitle}>{title}</h2>
      {children}
    </section>
  );
}

/** Who sees each choice, as the select and its menu name it. */
function choiceLabel(c: Choice, field: EditField, onlyLabel: string) {
  switch (c) {
    case "everyone":
      return "Every member";
    case "officers":
      return "Officers";
    case "only-me":
      return onlyLabel;
    case "some":
      return field.audienceName ?? "Some people";
  }
}

/** The select button beside a field each member decides, as tall as the field. */
function WhoSelect({
  field,
  owner,
  onlyLabel,
  value,
  onChange,
}: {
  field: EditField;
  /** "your", or "Jordan's" when an officer edits someone else's profile. */
  owner: string;
  onlyLabel: string;
  value: Choice;
  onChange: (c: Choice) => void;
}) {
  const options: Choice[] = [
    ...(field.visibility === "some" ? (["some"] as const) : []),
    "everyone",
    "officers",
    "only-me",
  ];
  const button = useRef<HTMLButtonElement>(null);
  useKeptControl(button, {
    label: `Who can see ${field.name}`,
    get: () => value,
    set: (kept) => {
      const option = options.find((c) => c === kept);
      if (option) onChange(option);
    },
  });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={button}
          variant="default"
          // The current choice ends the name too, so it holds the visible text.
          aria-label={`Who can see ${owner} ${field.name.toLowerCase()}: ${choiceLabel(value, field, onlyLabel)}`}
          className="w-full justify-start"
        >
          <Eye aria-hidden />
          {choiceLabel(value, field, onlyLabel)}
          <ChevronDown aria-hidden className="ml-auto" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {options.map((c) => (
          <DropdownMenuItem key={c} onSelect={() => onChange(c)}>
            <span className="flex size-4 shrink-0">
              {c === value && <Check aria-hidden />}
            </span>
            {choiceLabel(c, field, onlyLabel)}
          </DropdownMenuItem>
        ))}
        <p className={cn("px-2 pt-2 text-fg-muted", TYPE.small)}>
          Officers who manage the roster always see it.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The line beside a field the chapter decides. */
function ChapterDecides({
  id,
  field,
  who: viewer,
}: {
  id: string;
  field: EditField;
  /** "you" for the member's own profile, else their first name. */
  who: string;
}) {
  const who = {
    everyone: "Every member sees this.",
    officers: "Officers see this.",
    "only-me": `Only ${viewer} and officers who manage members see this.`,
    some: `${field.audienceName ?? "Some people"} see this.`,
  }[field.visibility];
  return <SeenBy id={id}>{who} Set by the chapter.</SeenBy>;
}

const seenById = (field: EditField) => `field-${field.id}-seen-by`;

/** The line that says who sees a field nobody chooses that for. */
function SeenBy({
  id,
  className,
  children,
}: {
  /** The field's `noteId`. */
  id: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <p
      id={id}
      className={cn(
        "flex items-center gap-1.5 text-fg-muted",
        TYPE.small,
        className,
      )}
    >
      <Eye aria-hidden className="size-3 shrink-0" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}
