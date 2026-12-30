"use client";

import { CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import {
  COLOR,
  COLOR_ERROR,
  ColorField,
  LogoField,
  useLogo,
} from "@/components/logo-and-color-fields";
import { LogoMark } from "@/components/logo-mark";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { useRefusedSave } from "@/components/refused-save";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { RadioGroup } from "@/components/ui/radio-group";
import { TYPE } from "@/components/ui/type";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { behindEmailLine } from "@/lib/behind-email";
import { appNameError } from "@/lib/app-name";
import { looksLikeEmail } from "@/lib/sign-in";
import { timeZoneQuestion } from "@/lib/time-zone-question";
import { US_TIME_ZONES } from "@/lib/time-zones";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { cn, within15s, failedText } from "@/lib/utils";
import { markColors } from "@/lib/chapter-color";
import { DOMAIN, DOMAIN_ERROR, normalizeDomain } from "@/lib/workspace-domain";
import {
  readTimeZoneChange,
  saveGeneral,
  startLogoUpload,
} from "../../actions";

// Settings › Chapter › General: the app's name, address for replies, time
// zone, logo, color and Google Workspace domain. The name, logo and color are
// the same saved values as the system admin's Name and logo.

type Fields = {
  appName: string;
  /** Where replies to HQ's emails go; empty for the sending account. */
  contactEmail: string;
  timeZone: string;
  color: string;
  workspaceDomain: string;
  progressSoFar: boolean;
  /** Typed, so a half-typed number isn't lost. */
  behindEmailDays: string;
  showEndedPositions: boolean;
};
type Errors = Partial<Record<keyof Fields | "logo", string>>;

// Stored files belong to a record; the chapter's settings have no id of
// their own, so the logo belongs to the nil id.
const CHAPTER = "00000000-0000-0000-0000-000000000000";

function check({
  appName,
  contactEmail,
  color,
  workspaceDomain,
  behindEmailDays,
}: Fields): Errors {
  const errors: Errors = {};
  const nameError = appNameError(appName);
  if (nameError) errors.appName = nameError;
  if (contactEmail.trim() && !looksLikeEmail(contactEmail.trim())) {
    errors.contactEmail = "Enter an email address, like name@example.com.";
  }
  if (!COLOR.test(color.trim())) errors.color = COLOR_ERROR;
  const domain = normalizeDomain(workspaceDomain);
  if (workspaceDomain.trim() && !DOMAIN.test(domain)) {
    errors.workspaceDomain = DOMAIN_ERROR;
  }
  const days = Number(behindEmailDays.trim());
  if (!Number.isInteger(days) && Number.isFinite(days)) {
    errors.behindEmailDays = "Enter a whole number of days, like 7.";
  } else if (!behindEmailDays.trim() || !(days >= 1 && days <= 60)) {
    errors.behindEmailDays = "Enter a number of days from 1 to 60, like 7.";
  }
  return errors;
}

export const GeneralForm = startsAfresh(OpenGeneralForm);

function OpenGeneralForm({
  requirements,
  currentTerm,
  today,
  saved,
  logoUrl,
  otherZones,
  accountsOnDomain,
}: {
  /** The requirements switch is on, so its section shows and is saved. */
  requirements: boolean;
  /** The term running today, to say when its email goes out. */
  currentTerm: { name: string; endsOn: string } | null;
  today: string;
  saved: Fields;
  /** How many position accounts are on the saved Workspace domain. */
  accountsOnDomain: number;
  logoUrl: string | null;
  otherZones: { value: string; label: string }[];
}) {
  const [fields, setFields] = useState(saved);
  const [errors, setErrors] = useState<Errors>({});
  const [checked, setChecked] = useState(false);
  const logo = useLogo(logoUrl, (size) =>
    startLogoUpload({
      kind: "logo",
      contentType: "image/png",
      size,
      belongsToType: "chapter-settings",
      belongsToId: CHAPTER,
    }),
  );
  const [saving, setSaving] = useState(false);
  const { keep, showLatest } = useKeptPage();
  const { refuse, clear, why } = useRefusedSave();
  const focusRefused = useRefusedField();
  // The address for replies as last saved, to tell when it changes.
  const [replies, setReplies] = useState(saved.contactEmail);
  const [showEnded, setShowEnded] = useState(saved.showEndedPositions);
  /** The time zone as this page last loaded or saved it. */
  const [timeZone, setTimeZone] = useState(saved.timeZone);
  const [confirmDomain, setConfirmDomain] = useState(false);
  const [zoneQuestion, setZoneQuestion] = useState({
    open: false,
    title: "",
    text: "",
  });
  const domain = normalizeDomain(fields.workspaceDomain);
  const typed = {
    appName: fields.appName.trim(),
    contactEmail: fields.contactEmail.trim(),
    timeZone: fields.timeZone,
    color: fields.color.trim(),
    domain,
    progressSoFar: fields.progressSoFar,
    behindEmailDays: fields.behindEmailDays.trim(),
    showEndedPositions: fields.showEndedPositions,
    logo: logo.saving().logoFileId,
  };
  const leaving = useAskBeforeLeaving({ typed, showsSaved: true, saving });

  // A link to this field (from a position with no domain to use) focuses it.
  useEffect(() => {
    if (window.location.hash === "#workspace-domain") {
      const field = document.getElementById("workspace-domain");
      field?.focus({ preventScroll: true });
      // Centred, so the phone's fixed Save bar and tabs don't cover it.
      field?.scrollIntoView({ block: "center" });
    }
  }, []);

  const set =
    (key: Exclude<keyof Fields, "progressSoFar" | "showEndedPositions">) =>
    (value: string) => {
      const next = { ...fields, [key]: value };
      setFields(next);
      // Fields already shown as wrong are checked again as they change.
      if (checked) setErrors((e) => ({ ...check(next), logo: e.logo }));
    };

  const behindDays = Number(fields.behindEmailDays.trim());
  const behindLine =
    currentTerm && Number.isInteger(behindDays) && behindDays >= 1
      ? behindEmailLine(currentTerm, behindDays, today)
      : undefined;

  const color = COLOR.test(fields.color.trim())
    ? fields.color.trim()
    : saved.color;
  const { uploading, previewUrl } = logo;

  function cancel() {
    setFields(saved);
    setErrors({});
    setChecked(false);
    logo.reset();
    clear();
    showLatest();
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving || uploading) return;
    const found = check(fields);
    setChecked(true);
    setErrors(found);
    const first = (
      [
        "appName",
        "contactEmail",
        "color",
        "workspaceDomain",
        "behindEmailDays",
      ] as const
    ).find((k) => found[k]);
    if (first) {
      const id = first === "workspaceDomain" ? "workspace-domain" : first;
      focusField(id);
      return;
    }
    if (fields.timeZone === timeZone) askAboutDomain();
    else void askAboutZone();
  }

  /** A new zone changes the time upcoming events show, so it asks first. */
  async function askAboutZone() {
    setSaving(true);
    clear();
    keep();
    let goOn = false;
    try {
      const change = await within15s(
        readTimeZoneChange({ timeZone: fields.timeZone }),
        { read: true },
      );
      if (!change.ok) {
        // A zone that's wrong in itself is the save's to refuse.
        if (change.error === "invalid-input") goOn = true;
        else if (!refuse(change)) throw new Error(change.error);
      } else {
        const { refused, ...moving } = change.data;
        const question = timeZoneQuestion(timeZone, fields.timeZone, moving);
        if (refused) {
          refuse({
            ok: false,
            error: "invalid-input",
            fieldErrors: { "": [refused] },
          });
        } else if (question) setZoneQuestion({ open: true, ...question });
        else goOn = true;
      }
    } catch (error) {
      toast.error(failedText(error, "Couldn't save your changes."));
    }
    setSaving(false);
    if (goOn) askAboutDomain();
  }

  function askAboutDomain() {
    // Accounts on the old domain keep working, but it's worth saying so.
    if (accountsOnDomain > 0 && domain !== saved.workspaceDomain) {
      setConfirmDomain(true);
      return;
    }
    void save();
  }

  async function save() {
    setSaving(true);
    clear();
    keep();
    const contactEmail = fields.contactEmail.trim();
    try {
      const result = await within15s(
        saveGeneral({
          appName: fields.appName.trim(),
          contactEmail: contactEmail || null,
          // Only a new one, so a page left open doesn't take back someone else's.
          ...(fields.timeZone !== timeZone && { timeZone: fields.timeZone }),
          color: fields.color.trim(),
          workspaceDomain: domain || null,
          ...(fields.showEndedPositions !== showEnded && {
            showEndedPositions: fields.showEndedPositions,
          }),
          ...(requirements && {
            progressSoFar: fields.progressSoFar,
            behindEmailDays: Number(fields.behindEmailDays.trim()),
          }),
          ...logo.saving(),
        }),
      );
      if (result.ok) {
        leaving.saved({ ...typed, logo: undefined });
        showLatest();
        setFields((current) => ({
          ...current,
          contactEmail,
          workspaceDomain: domain,
        }));
        logo.reset();
        setChecked(false);
        // Named, so a slip in the address shows.
        toast.success(
          contactEmail && contactEmail !== replies
            ? `Saved. Replies go to ${contactEmail}.`
            : "Saved.",
        );
        setReplies(contactEmail);
        setTimeZone(fields.timeZone);
        setShowEnded(fields.showEndedPositions);
      } else if (refuse(result)) {
        // Said at the top.
      } else if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setErrors({
          appName: f.appName?.[0],
          contactEmail: f.contactEmail?.[0],
          timeZone: f.timeZone?.[0],
          color: f.color?.[0],
          workspaceDomain: f.workspaceDomain?.[0],
          behindEmailDays: f.behindEmailDays?.[0],
          logo: f.fileId?.[0],
        });
        const wrong = [
          f.appName && "appName",
          f.contactEmail && "contactEmail",
          f.timeZone && "timeZone",
          f.fileId && "logo",
          f.color && "color",
          f.workspaceDomain && "workspace-domain",
          f.behindEmailDays && "behindEmailDays",
        ].filter((id) => id !== undefined);
        focusRefused(...wrong);
      } else {
        throw new Error(result.error);
      }
    } catch (error) {
      toast.error(failedText(error, "Couldn't save your changes."));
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
        disabled={uploading}
        className={bar ? "flex-1 md:flex-none" : undefined}
      >
        {saving ? "Saving…" : uploading ? "Uploading…" : "Save changes"}
      </Button>
      <Button
        variant={bar ? "invisible" : "default"}
        size={bar ? "bar" : "control"}
        onClick={cancel}
        disabled={saving}
      >
        Cancel
      </Button>
    </>
  );

  return (
    <form onSubmit={submit} noValidate className="pb-17.25 lg:pb-0">
      {leaving.question}
      <KeptNotice busy={saving} />
      {why}
      <div className="flex flex-col gap-4">
        <Field
          id="appName"
          label="App name"
          hint="What members call the app. It shows in the menu, on the sign-in page, in every email and in the browser tab. The system admin can change it too."
          error={errors.appName}
        >
          {(props) => (
            <input
              {...props}
              value={fields.appName}
              onChange={(e) => set("appName")(e.target.value)}
              autoComplete="off"
              className={fieldClass(errors.appName)}
            />
          )}
        </Field>

        <Field
          id="contactEmail"
          label="Address for replies"
          optional
          hint="When someone replies to an email from HQ, it goes here. Use one that several officers read, like a Google Group, so it doesn't change with each term."
          error={errors.contactEmail}
          below={
            !fields.contactEmail.trim() && (
              <span className="flex gap-2 text-attention-fg">
                <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
                <span className="min-w-0 break-words">
                  Replies go to the account HQ sends from, where nobody may read
                  them.
                </span>
              </span>
            )
          }
        >
          {(props) => (
            <input
              {...props}
              type="email"
              value={fields.contactEmail}
              onChange={(e) => set("contactEmail")(e.target.value)}
              placeholder="officers@yourchapter.org"
              autoComplete="off"
              className={fieldClass(errors.contactEmail)}
            />
          )}
        </Field>

        <Field
          id="timeZone"
          label="Time zone"
          hint="Event times, due dates and the audit log use it."
          error={errors.timeZone}
        >
          {(props) => (
            <select
              {...props}
              value={fields.timeZone}
              onChange={(e) => set("timeZone")(e.target.value)}
              className={cn(fieldClass(errors.timeZone), "md:w-80")}
            >
              {US_TIME_ZONES.map((z) => (
                <option key={z.value} value={z.value}>
                  {z.label}
                </option>
              ))}
              <hr />
              {otherZones.map((z) => (
                <option key={z.value} value={z.value}>
                  {z.label}
                </option>
              ))}
            </select>
          )}
        </Field>

        <LogoField
          logo={logo}
          name={fields.appName}
          color={color}
          hint="A PNG with a transparent background, at least 512 × 512 pixels."
          status={(has) =>
            has ? "Your chapter's logo" : "Using the letter mark"
          }
          error={errors.logo}
          onChoose={() => setErrors((e) => ({ ...e, logo: undefined }))}
        />

        <ColorField
          label="Chapter color"
          hint="Used only for the logo mark, the app icon and the installed app's opening screen."
          value={fields.color}
          shown={color}
          error={errors.color}
          onChange={set("color")}
        />
        <div>
          <div className="flex min-h-14 items-center gap-2 rounded-md border border-border-default bg-canvas-subtle px-3">
            <span className="contents" style={markColors(color)}>
              <LogoMark
                className="size-7"
                name={fields.appName}
                logoUrl={previewUrl}
              />
            </span>
            <span className="min-w-0 flex-1 truncate font-semibold">
              {fields.appName.trim() || "…"}
            </span>
            <span className="text-[0.8125rem] leading-4.5 text-fg-muted lg:text-xs">
              Preview
            </span>
          </div>
          <p className="mt-1 text-[0.8125rem] leading-4.5 text-fg-muted md:text-sm md:leading-5 lg:text-xs lg:leading-4.5">
            The app puts white or dark letters on the color, whichever is easier
            to read.
          </p>
        </div>

        <Field
          id="workspace-domain"
          label="Google Workspace domain"
          hint="The part after the @ in the chapter's Google accounts. Position accounts must be on it."
          error={errors.workspaceDomain}
        >
          {(props) => (
            <input
              {...props}
              value={fields.workspaceDomain}
              onChange={(e) => set("workspaceDomain")(e.target.value)}
              placeholder="yourchapter.org"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              inputMode="url"
              className={fieldClass(errors.workspaceDomain)}
            />
          )}
        </Field>
      </div>

      {requirements && (
        <section className="mt-8">
          <h2 className={cn("mb-2", TYPE.sectionTitle)}>Requirements</h2>
          <RadioGroup
            label="How percentage requirements show"
            value={fields.progressSoFar ? "so-far" : "term"}
            onChange={(v) =>
              setFields({ ...fields, progressSoFar: v === "so-far" })
            }
            options={[
              {
                value: "term",
                label: "Including events to come",
                hint: "Attended 3 of 12, needs 6 of the 8 left.",
              },
              {
                value: "so-far",
                label: "So far",
                hint: "3 of 4 so far (75%).",
              },
            ]}
          />
          <div className="mt-6">
            <Field
              id="behindEmailDays"
              label={'"You\'re behind" email'}
              hint="Members behind on a requirement get one email this many days before the term ends."
              below={behindLine}
              error={errors.behindEmailDays}
            >
              {(props) => (
                <span className="flex items-center gap-2">
                  <input
                    {...props}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    value={fields.behindEmailDays}
                    onChange={(e) => set("behindEmailDays")(e.target.value)}
                    className={cn(fieldClass(errors.behindEmailDays), "w-34")}
                  />
                  <span className="text-fg-muted">days</span>
                </span>
              )}
            </Field>
          </div>
        </section>
      )}

      <section className="mt-8">
        <h2 className={TYPE.sectionTitle}>Positions</h2>
        <CheckboxRow
          className="mt-2"
          checked={fields.showEndedPositions}
          onCheckedChange={(on) =>
            setFields({ ...fields, showEndedPositions: on })
          }
          detail="Their profile and the position's page show that they held it, with the dates. Off: neither does. HQ keeps the dates either way, so turning this on shows earlier ones too."
        >
          Show positions members were taken off during a term
        </CheckboxRow>
      </section>

      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
      >
        {buttons(true)}
      </div>

      <Dialog
        open={zoneQuestion.open}
        onOpenChange={(open) => setZoneQuestion((q) => ({ ...q, open }))}
      >
        <DialogContent
          title={zoneQuestion.title}
          description={zoneQuestion.text}
          footer={
            <>
              <DialogClose asChild>
                <Button autoFocus>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                onClick={() => {
                  setZoneQuestion((q) => ({ ...q, open: false }));
                  askAboutDomain();
                }}
              >
                Change time zone
              </Button>
            </>
          }
        />
      </Dialog>

      <Dialog open={confirmDomain} onOpenChange={setConfirmDomain}>
        <DialogContent
          title={`${domain ? "Change" : "Clear"} the Google Workspace domain?`}
          description={`${accountsOnDomain === 1 ? "1 position account is" : `${accountsOnDomain} position accounts are`} on @${saved.workspaceDomain}. ${accountsOnDomain === 1 ? "It keeps" : "They keep"} working, but ${domain ? `new position accounts must be on @${domain}` : "nobody can set a position account until a domain is set"}.`}
          footer={
            <>
              <DialogClose asChild>
                <Button autoFocus>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                onClick={() => {
                  setConfirmDomain(false);
                  void save();
                }}
              >
                {domain ? "Change domain" : "Clear domain"}
              </Button>
            </>
          }
        />
      </Dialog>
    </form>
  );
}
