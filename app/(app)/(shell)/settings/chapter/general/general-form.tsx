"use client";

import { CircleAlert, Upload } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { LogoMark } from "@/components/logo-mark";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { useRefusedSave } from "@/components/refused-save";
import { Button, wrapsLabel } from "@/components/ui/button";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { RadioGroup } from "@/components/ui/radio-group";
import { TYPE } from "@/components/ui/type";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { fullAppName } from "@/lib/app-name";
import { prepareLogo } from "@/lib/prepare-logo";
import { looksLikeEmail } from "@/lib/sign-in";
import { timeZoneQuestion } from "@/lib/time-zone-question";
import { US_TIME_ZONES } from "@/lib/time-zones";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { cn, within15s } from "@/lib/utils";
import { onChapterColor } from "@/lib/chapter-color";
import { DOMAIN, DOMAIN_ERROR, normalizeDomain } from "@/lib/workspace-domain";
import {
  readTimeZoneChange,
  saveGeneral,
  startLogoUpload,
} from "../../actions";

// Settings › Chapter › General: name, address for replies, time zone, logo,
// color and Google Workspace domain. The logo uploads as soon as it's chosen and is kept only
// when the form is saved, so Cancel keeps the old one.

type Fields = {
  name: string;
  /** Where replies to HQ's emails go; empty for the sending account. */
  contactEmail: string;
  timeZone: string;
  color: string;
  workspaceDomain: string;
  progressSoFar: boolean;
  showEndedPositions: boolean;
};
type Errors = Partial<Record<keyof Fields | "logo", string>>;

/** The logo as the form has it: unchanged, a new upload, or removed. */
type Logo =
  | { kind: "saved" }
  | { kind: "new"; fileId: string; preview: string; notSquare: boolean }
  | { kind: "removed" };

type Upload =
  | { state: "idle" }
  | { state: "uploading" }
  | { state: "failed"; file: File }
  | { state: "refused"; reason: string };

const COLOR = /^#[0-9a-f]{6}$/i;
// Stored files belong to a record; the chapter's settings have no id of
// their own, so the logo belongs to the nil id.
const CHAPTER = "00000000-0000-0000-0000-000000000000";

function check({ name, contactEmail, color, workspaceDomain }: Fields): Errors {
  const errors: Errors = {};
  const trimmed = name.trim();
  if (!trimmed) errors.name = "Enter the chapter's name.";
  else if (trimmed.length > 24) {
    errors.name = "Keep the name to 24 characters or fewer.";
  }
  if (contactEmail.trim() && !looksLikeEmail(contactEmail.trim())) {
    errors.contactEmail = "Enter an email address, like name@example.com.";
  }
  if (!COLOR.test(color.trim())) errors.color = "Enter a color like #003087.";
  const domain = normalizeDomain(workspaceDomain);
  if (workspaceDomain.trim() && !DOMAIN.test(domain)) {
    errors.workspaceDomain = DOMAIN_ERROR;
  }
  return errors;
}

export const GeneralForm = startsAfresh(OpenGeneralForm);

function OpenGeneralForm({
  requirements,
  saved,
  sendingEmail,
  logoUrl,
  otherZones,
  accountsOnDomain,
}: {
  /** The requirements switch is on, so its section shows and is saved. */
  requirements: boolean;
  saved: Fields;
  /** The account HQ sends from, where replies go while the field is empty. */
  sendingEmail: string | null;
  /** How many position accounts are on the saved Workspace domain. */
  accountsOnDomain: number;
  logoUrl: string | null;
  otherZones: { value: string; label: string }[];
}) {
  const [fields, setFields] = useState(saved);
  const [errors, setErrors] = useState<Errors>({});
  const [checked, setChecked] = useState(false);
  const [logo, setLogo] = useState<Logo>({ kind: "saved" });
  const [upload, setUpload] = useState<Upload>({ state: "idle" });
  const [saving, setSaving] = useState(false);
  const { keep, showLatest } = useKeptPage();
  const { refuse, clear, why } = useRefusedSave();
  const focusRefused = useRefusedField();
  // The address for replies as last saved, to tell when it changes.
  const [replies, setReplies] = useState(saved.contactEmail);
  const [showEnded, setShowEnded] = useState(saved.showEndedPositions);
  /** The time zone as this page last loaded or saved it. */
  const [timeZone, setTimeZone] = useState(saved.timeZone);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [confirmDomain, setConfirmDomain] = useState(false);
  const [zoneQuestion, setZoneQuestion] = useState({
    open: false,
    title: "",
    text: "",
  });
  const domain = normalizeDomain(fields.workspaceDomain);
  const typed = {
    name: fields.name.trim(),
    contactEmail: fields.contactEmail.trim(),
    timeZone: fields.timeZone,
    color: fields.color.trim(),
    domain,
    progressSoFar: fields.progressSoFar,
    showEndedPositions: fields.showEndedPositions,
    logo:
      logo.kind === "new" ? logo.fileId : logo.kind === "removed" ? "" : null,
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

  const previewUrl =
    logo.kind === "new" ? logo.preview : logo.kind === "saved" ? logoUrl : null;
  const hasLogo = previewUrl !== null;
  const color = COLOR.test(fields.color.trim())
    ? fields.color.trim()
    : saved.color;
  const uploading = upload.state === "uploading";

  async function sendLogo(file: File) {
    setUpload({ state: "uploading" });
    const prepared = await prepareLogo(file);
    if (!prepared.ok) {
      setUpload({ state: "refused", reason: prepared.reason });
      return;
    }
    try {
      const link = await within15s(
        startLogoUpload({
          kind: "logo",
          contentType: "image/png",
          size: prepared.blob.size,
          belongsToType: "chapter-settings",
          belongsToId: CHAPTER,
        }),
        { read: true },
      );
      if (!link.ok) {
        const reason =
          link.error === "invalid-input" ? link.fieldErrors.size?.[0] : null;
        setUpload(
          reason ? { state: "refused", reason } : { state: "failed", file },
        );
        return;
      }
      const put = await fetch(link.data.url, {
        method: "PUT",
        body: prepared.blob,
        headers: { "content-type": "image/png" },
        signal: AbortSignal.timeout(15_000),
      });
      if (!put.ok) throw new Error(`Upload answered ${put.status}.`);
      if (logo.kind === "new") URL.revokeObjectURL(logo.preview);
      setLogo({
        kind: "new",
        fileId: link.data.fileId,
        preview: URL.createObjectURL(prepared.blob),
        notSquare: prepared.notSquare,
      });
      setUpload({ state: "idle" });
    } catch {
      setUpload({ state: "failed", file });
    }
  }

  function cancel() {
    setFields(saved);
    setErrors({});
    setChecked(false);
    setLogo({ kind: "saved" });
    setUpload({ state: "idle" });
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
      ["name", "contactEmail", "color", "workspaceDomain"] as const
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
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save your changes. Try again.");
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
          name: fields.name.trim(),
          contactEmail: contactEmail || null,
          // Only a new one, so a page left open doesn't take back someone else's.
          ...(fields.timeZone !== timeZone && { timeZone: fields.timeZone }),
          color: fields.color.trim(),
          workspaceDomain: domain || null,
          ...(fields.showEndedPositions !== showEnded && {
            showEndedPositions: fields.showEndedPositions,
          }),
          ...(requirements && { progressSoFar: fields.progressSoFar }),
          ...(logo.kind === "new" && { logoFileId: logo.fileId }),
          ...(logo.kind === "removed" && { logoFileId: null }),
        }),
      );
      if (result.ok) {
        leaving.saved({ ...typed, logo: null });
        showLatest();
        setFields((current) => ({
          ...current,
          contactEmail,
          workspaceDomain: domain,
        }));
        setLogo({ kind: "saved" });
        setChecked(false);
        // Named, so a slip in the address shows.
        const goTo = contactEmail || sendingEmail;
        toast.success(
          contactEmail !== replies && goTo
            ? `Saved. Replies go to ${goTo}.`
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
          name: f.name?.[0],
          contactEmail: f.contactEmail?.[0],
          timeZone: f.timeZone?.[0],
          color: f.color?.[0],
          workspaceDomain: f.workspaceDomain?.[0],
          logo: f.fileId?.[0],
        });
        const wrong = [
          f.name && "name",
          f.contactEmail && "contactEmail",
          f.timeZone && "timeZone",
          f.fileId && "logo",
          f.color && "color",
          f.workspaceDomain && "workspace-domain",
        ].filter((id) => id !== undefined);
        focusRefused(...wrong);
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
          id="name"
          label="Name"
          hint={`HQ calls itself "${fullAppName(fields.name.trim() || "…")}" in the app bar and in emails. Keep it short so it fits the app bar. The sign-in page changes the next time HQ is updated.`}
          error={errors.name}
        >
          {(props) => (
            <input
              {...props}
              value={fields.name}
              onChange={(e) => set("name")(e.target.value)}
              autoComplete="off"
              className={fieldClass(errors.name)}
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
            !fields.contactEmail.trim() &&
            sendingEmail && (
              <span className="flex gap-2 text-attention-fg">
                <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
                <span className="min-w-0 break-words">
                  Replies go to {sendingEmail}, where nobody may read them.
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
          previewUrl={previewUrl}
          hasLogo={hasLogo}
          notSquare={logo.kind === "new" && logo.notSquare}
          upload={upload}
          error={errors.logo}
          fileInput={fileInput}
          onChoose={(file) => {
            setErrors((e) => ({ ...e, logo: undefined }));
            void sendLogo(file);
          }}
          onRemove={() => setConfirmRemove(true)}
        />

        <Field
          id="color"
          label="Chapter color"
          hint="Used only for the logo mark, the app icon and the installed app's opening screen."
          error={errors.color}
        >
          {(props) => (
            <div className="flex items-center gap-2">
              <label className="relative flex size-11 shrink-0 items-center justify-center lg:size-10 pointer-coarse:size-11">
                {/* Placeholder copy. Kept apart from "Chapter color" so the hex field is that field's only label. */}
                <span className="sr-only">Open the color picker</span>
                <input
                  type="color"
                  value={color.toLowerCase()}
                  onChange={(e) => set("color")(e.target.value.toUpperCase())}
                  className="peer absolute inset-0 size-full cursor-pointer opacity-0"
                />
                <span
                  aria-hidden
                  className="size-10 rounded-md border border-border-field outline-offset-2 outline-(--focus-ring) peer-focus-visible:outline-2"
                  style={{ backgroundColor: color }}
                />
              </label>
              <input
                {...props}
                value={fields.color}
                onChange={(e) => set("color")(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                className={cn(fieldClass(errors.color), "w-34 min-w-0")}
              />
            </div>
          )}
        </Field>
        <div>
          <div className="flex min-h-14 items-center gap-2 rounded-md border border-border-default bg-canvas-subtle px-3">
            <span
              className="contents"
              style={
                {
                  "--chapter": color,
                  "--on-chapter": onChapterColor(color),
                } as React.CSSProperties
              }
            >
              <LogoMark className="size-7" logoUrl={previewUrl} />
            </span>
            <span className="min-w-0 flex-1 truncate font-semibold">
              {fullAppName(fields.name.trim() || "…")}
            </span>
            <span className="text-[0.8125rem] leading-4.5 text-fg-muted lg:text-xs">
              Preview
            </span>
          </div>
          <p className="mt-1 text-[0.8125rem] leading-4.5 text-fg-muted md:text-sm md:leading-5 lg:text-xs lg:leading-4.5">
            HQ puts white or dark letters on the color, whichever is easier to
            read.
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
                label: "Over the whole term",
                hint: "Attended 3 of 12, needs 6 of the 8 left.",
              },
              {
                value: "so-far",
                label: "So far",
                hint: "3 of 4 so far (75%).",
              },
            ]}
          />
        </section>
      )}

      {/* Placeholder copy, not yet worded by the designer. */}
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

      <Dialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <DialogContent
          title="Remove the logo?"
          description="HQ shows the placeholder mark until you upload another."
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                onClick={() => {
                  setLogo({ kind: "removed" });
                  setUpload({ state: "idle" });
                  setConfirmRemove(false);
                }}
              >
                Remove logo
              </Button>
            </>
          }
        />
      </Dialog>
    </form>
  );
}

/** The logo preview, with Upload logo and Remove logo and the upload's states. */
function LogoField({
  previewUrl,
  hasLogo,
  notSquare,
  upload,
  error,
  fileInput,
  onChoose,
  onRemove,
}: {
  previewUrl: string | null;
  hasLogo: boolean;
  notSquare: boolean;
  upload: Upload;
  error?: string;
  fileInput: React.RefObject<HTMLInputElement | null>;
  onChoose: (file: File) => void;
  onRemove: () => void;
}) {
  const hintId = useId();
  const message =
    upload.state === "refused"
      ? upload.reason
      : upload.state === "failed"
        ? "Couldn't upload."
        : error;
  return (
    <div id="logo" role="group" aria-labelledby={`${hintId}-label`}>
      <p id={`${hintId}-label`} className="font-semibold">
        Logo
      </p>
      <p id={hintId} className={cn("mt-1 text-fg-muted", TYPE.small)}>
        A PNG with a transparent background, at least 512 × 512 pixels.
      </p>
      <div className="mt-2 flex items-start gap-3">
        <div className="flex size-[72px] shrink-0 items-center justify-center rounded-md border border-border-default bg-canvas-subtle">
          <LogoMark className="size-12" logoUrl={previewUrl} />
        </div>
        <div className="flex min-w-0 flex-col items-start gap-1">
          <div className="flex flex-wrap gap-2">
            <Button
              busy={upload.state === "uploading"}
              onClick={() => fileInput.current?.click()}
              aria-describedby={message ? `${hintId} ${hintId}-error` : hintId}
              className={wrapsLabel}
            >
              {upload.state !== "uploading" && <Upload aria-hidden />}
              {upload.state === "uploading" ? "Uploading…" : "Upload logo"}
            </Button>
            {hasLogo && (
              <Button variant="danger-outline" size="small" onClick={onRemove}>
                Remove logo
              </Button>
            )}
          </div>
          <p className={cn("text-fg-muted", TYPE.small)}>
            {/* Placeholder copy: HQ doesn't keep an uploaded file's name. */}
            {hasLogo ? "Your chapter's logo" : "Using the placeholder mark"}
          </p>
          {notSquare && (
            <p className={cn("text-fg-muted", TYPE.small)}>
              Your logo isn&apos;t square, so HQ fits it inside the square.
            </p>
          )}
        </div>
      </div>
      <input
        ref={fileInput}
        type="file"
        accept="image/png"
        aria-label="Logo file"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) onChoose(file);
        }}
      />
      {message && (
        <div role="alert">
          <FieldError id={`${hintId}-error`}>{message}</FieldError>
          {upload.state === "failed" && (
            <Button
              size="small"
              className="mt-2"
              onClick={() => onChoose(upload.file)}
            >
              Try again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
