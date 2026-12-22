"use client";

import { Braces, CircleAlert, Eye, Mail, Reply } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { MemberPicker, type PickableMember } from "@/components/member-picker";
import {
  RichTextEditor,
  type UploadImage,
} from "@/components/rich-text-editor";
import { SquareAvatar } from "@/components/ui/avatar";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { draftKey } from "@/lib/drafts";
import {
  andList,
  emailHtml,
  FIRST_NAME,
  groupEmailFooter,
  messageProblem,
} from "@/lib/group-email";
import { sanitizeRichText } from "@/lib/rich-text";
import { useHydrated } from "@/lib/use-media";
import { cn, within15s } from "@/lib/utils";
import type {
  GroupChoice,
  GroupEmailFormData,
  Recipient,
} from "@/server/group-email";
import { Page } from "../../../_shell/page-frame";
import { actionBar, plural } from "../../groups/parts";
import { cover, send } from "../actions";
import { Fact } from "../parts";

// New email: the audience, subject and message, where it comes from and
// where replies go, then Preview or Send. What's typed is kept on this device
// until it's sent or discarded.

const START = `<p>Hi ${FIRST_NAME},</p><p><br></p>`;

type Draft = { id: string; chosen: string[]; subject: string; body: string };
type Coverage = Awaited<ReturnType<typeof cover>>;
type Errors = Partial<Record<"audience" | "subject" | "body", string>>;

const blank = (): Draft => ({
  id: crypto.randomUUID(),
  chosen: [],
  subject: "",
  body: START,
});

function readDraft(key: string): Draft | null {
  try {
    const d = JSON.parse(localStorage.getItem(key) ?? "null");
    return d &&
      typeof d.id === "string" &&
      Array.isArray(d.chosen) &&
      typeof d.subject === "string" &&
      typeof d.body === "string"
      ? d
      : null;
  } catch {
    return null;
  }
}

const KIND: Record<GroupChoice["kind"], string> = {
  "saved-filter": "Saved filter",
  "account-type": "Account type",
  group: "Group",
  position: "Position",
};

const pickable = (c: GroupChoice): PickableMember => ({
  id: c.id,
  name: c.name,
  initials: "",
  kind: c.kind,
  detail: `${KIND[c.kind]} · ${plural(c.members, "member")}${c.kind === "saved-filter" ? " now" : ""}`,
  note: c.includes.length ? `Includes ${andList(c.includes)}` : undefined,
});

/** The send's audience from what's chosen. */
function audienceOf(chosen: GroupChoice[]) {
  const of = (kind: GroupChoice["kind"]) =>
    chosen.filter((c) => c.kind === kind).map((c) => c.id);
  return {
    accountTypeIds: of("account-type"),
    groupIds: of("group"),
    positionIds: of("position"),
    savedFilterId: of("saved-filter")[0] ?? null,
  };
}

// Placeholder copy, not yet worded by the designer.
const noUploads: UploadImage = async () => ({
  ok: false,
  reason: "Images can't be added to group emails yet.",
});

/** Waits for the browser, which alone holds the draft. */
export function EmailForm(props: {
  data: GroupEmailFormData;
  memberId: string;
}) {
  // Without JavaScript this is as far as the form gets: the draft lives in the
  // browser.
  if (!useHydrated()) {
    return (
      <Page title="New email" width="form">
        <noscript>
          {/* Placeholder copy, not yet worded by the designer. */}
          <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
            Group email needs JavaScript. Turn it on in your browser to write
            and send an email.
          </p>
        </noscript>
      </Page>
    );
  }
  return <Form {...props} />;
}

function Form({
  data,
  memberId,
}: {
  data: GroupEmailFormData;
  memberId: string;
}) {
  const router = useRouter();
  const key = draftKey("group-email-draft", memberId);
  const [saved] = useState(() => readDraft(key));
  const [draft, setDraft] = useState<Draft>(() => saved ?? blank());
  const [resumed, setResumed] = useState(saved !== null);
  // A new key opens the editor afresh with the draft's message.
  const [editorKey, setEditorKey] = useState(0);
  const [errors, setErrors] = useState<Errors>({});
  const [coverage, setCoverage] = useState<{
    of: string;
    result: Coverage;
  } | null>(null);
  const [preview, setPreview] = useState<{
    sample: Recipient[];
    at: number;
  } | null>(null);
  const [confirm, setConfirm] = useState<Coverage | null>(null);
  const [sending, setSending] = useState(false);
  // Send and Preview count the audience first, which can take a moment.
  const [counting, setCounting] = useState<"send" | "preview" | null>(null);
  const [failed, setFailed] = useState(false);
  const sent = useRef(false);

  // In the picker's order; a draft can hold something deleted since.
  const chosen = data.choices.filter((c) => draft.chosen.includes(c.id));
  const chosenKey = chosen.map((c) => c.id).join(",");
  const pickables = useMemo(() => data.choices.map(pickable), [data.choices]);

  useEffect(() => {
    if (sent.current) return;
    const untouched =
      !draft.subject && !draft.chosen.length && draft.body === START;
    if (untouched) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(draft));
  }, [draft, key]);

  // How many the chosen audience covers now, counted by the server.
  useEffect(() => {
    if (!chosenKey) return;
    let live = true;
    const ids = chosenKey.split(",");
    within15s(
      cover(audienceOf(data.choices.filter((c) => ids.includes(c.id)))),
    ).then(
      (result) => live && setCoverage({ of: chosenKey, result }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [chosenKey, data.choices]);
  const covered =
    chosenKey && coverage?.of === chosenKey ? coverage.result : null;

  const update = (patch: Partial<Draft>) =>
    setDraft((d) => ({ ...d, ...patch }));
  const clearError = (field: keyof Errors) =>
    setErrors((e) => ({ ...e, [field]: undefined }));
  const restore = (d: Draft) => {
    setDraft(d);
    setEditorKey((k) => k + 1);
  };

  const choose = (ids: string[]) => {
    // One saved filter at a time: choosing another replaces it.
    const filters = ids.filter(
      (id) => data.choices.find((c) => c.id === id)?.kind === "saved-filter",
    );
    update({ chosen: ids.filter((id) => !filters.slice(0, -1).includes(id)) });
    clearError("audience");
  };

  const discard = () => {
    const before = draft;
    restore(blank());
    setErrors({});
    setResumed(false);
    toast("Draft discarded.", {
      duration: 8000,
      action: { label: "Undo", onClick: () => restore(before) },
    });
  };

  async function askToSend() {
    const found: Errors = {};
    if (!chosen.length) found.audience = "Choose who gets this email.";
    if (!draft.subject.trim()) found.subject = "Add a subject.";
    const message = messageProblem(draft.body);
    if (message) found.body = message;
    setErrors(found);
    if (Object.keys(found).length) return;
    setCounting("send");
    try {
      setFailed(false);
      setConfirm(await within15s(cover(audienceOf(chosen))));
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't count who it goes to. Try again.");
    }
    setCounting(null);
  }

  async function sendNow() {
    if (!confirm) return;
    setSending(true);
    setFailed(false);
    const { savedFilterId, ...audience } = audienceOf(chosen);
    try {
      const result = await within15s(
        send({
          id: draft.id,
          subject: draft.subject,
          body: draft.body,
          audience,
          savedFilterId,
        }),
      );
      if (result.ok) {
        sent.current = true;
        localStorage.removeItem(key);
        toast.success(`Sending to ${plural(confirm.count, "member")}.`);
        router.push(`/group-email/${result.data.id}`);
        return;
      }
      if (result.error === "invalid-input") {
        setConfirm(null);
        setSending(false);
        setErrors(
          Object.fromEntries(
            Object.entries(result.fieldErrors).map(([k, v]) => [k, v[0]]),
          ),
        );
        return;
      }
    } catch {
      // Shown in the dialog below.
    }
    setFailed(true);
    setSending(false);
  }

  async function openPreview() {
    let sample: Recipient[] = [];
    if (chosen.length) {
      setCounting("preview");
      try {
        sample = (await within15s(cover(audienceOf(chosen)))).sample;
      } catch {
        // The preview shows the officer's own name instead.
      }
      setCounting(null);
    }
    setPreview({ sample, at: 0 });
  }

  const problems = Object.values(errors).filter(Boolean).length;
  const bounced = confirm?.bounced.map((b) => b.name) ?? [];
  const bouncedNames =
    bounced.length > 5
      ? `${bounced.slice(0, 5).join(", ")} and ${bounced.length - 5} more`
      : bounced.join(", ");
  const summed = chosen.reduce((n, c) => n + c.members, 0);

  return (
    <Page title="New email" width="form">
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void askToSend();
        }}
        className="flex flex-col gap-6 max-lg:pb-24"
      >
        {resumed && (
          <Flash
            variant="info"
            action={
              <Button size="small" onClick={discard}>
                Discard draft
              </Button>
            }
          >
            Picking up where you left off.
          </Flash>
        )}
        {problems >= 2 && (
          <Flash variant="danger">
            Fix {problems} problems before sending.
          </Flash>
        )}

        <div>
          <p className="font-semibold">To</p>
          <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
            Saved filters are counted again when you send.
          </p>
          <div className="mt-2">
            <MemberPicker
              members={pickables}
              chosen={chosen.map((c) => c.id)}
              onChange={choose}
              label="To"
              title="To"
              placeholder="Search saved filters, account types, groups and positions"
              chosenDetail
              summary={`${chosen.length} chosen${covered ? ` · Covers ${plural(covered.count, "member")}` : ""}`}
            />
          </div>
          {errors.audience ? (
            <FieldError id="group-email-to-error">{errors.audience}</FieldError>
          ) : (
            covered && (
              <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                Covers {plural(covered.count, "member")}
                {covered.bounced.length > 0 &&
                  `. ${covered.bounced.length} will be skipped because their email bounces.`}
              </p>
            )
          )}
        </div>

        <Field id="group-email-subject" label="Subject" error={errors.subject}>
          {(props) => (
            <input
              {...props}
              value={draft.subject}
              onChange={(e) => {
                update({ subject: e.target.value });
                clearError("subject");
              }}
              maxLength={200}
              className={fieldClass(errors.subject)}
            />
          )}
        </Field>

        <div>
          <Field
            id="group-email-message"
            label="Message"
            hint="{first name} becomes each member's first name."
            error={errors.body}
          >
            {() => (
              <RichTextEditor
                key={editorKey}
                id="group-email-message"
                label="Message"
                initialHtml={draft.body}
                onChange={(body) => {
                  update({ body });
                  clearError("body");
                }}
                uploadImage={noUploads}
                insert={{
                  text: FIRST_NAME,
                  label: "First name",
                  ariaLabel: "Insert first name",
                  tooltip: "Puts {first name} where the cursor is",
                  icon: Braces,
                }}
                tall
              />
            )}
          </Field>
          <ul className="mt-4 rounded-md border border-border-default bg-canvas">
            <Fact icon={Mail}>
              <p>From {data.fromName}</p>
              {data.sendingEmail && (
                <p className={cn("break-all text-fg-muted", TYPE.small)}>
                  {data.sendingEmail}
                </p>
              )}
            </Fact>
            <Fact icon={Reply}>
              <p>Replies go to you</p>
              <p className={cn("break-all text-fg-muted", TYPE.small)}>
                {data.sender.email}
              </p>
              <Link href="/profile" className={cn("text-link", TYPE.small)}>
                Change it in your profile
              </Link>
            </Fact>
          </ul>
        </div>

        <div
          data-bottom-bar
          className={cn(actionBar, "gap-2 lg:flex lg:items-center")}
        >
          <Button
            type="submit"
            variant="primary"
            busy={counting === "send"}
            disabled={counting !== null}
            className="max-lg:h-11 max-md:flex-1"
          >
            Send
          </Button>
          <Button
            busy={counting === "preview"}
            disabled={counting !== null}
            onClick={() => void openPreview()}
            className="max-lg:h-11"
          >
            <Eye aria-hidden />
            Preview
          </Button>
          <Link
            href="/group-email"
            className={cn(buttonClass("invisible"), "max-lg:hidden")}
          >
            Cancel
          </Link>
        </div>
      </form>

      <Dialog
        open={preview !== null}
        onOpenChange={(o) => !o && setPreview(null)}
      >
        {preview && (
          <DialogContent
            title="Preview"
            hideX
            className="md:w-[min(640px,calc(100vw-96px-48px))] lg:w-[640px]"
            footer={
              <DialogClose asChild>
                <Button>Close</Button>
              </DialogClose>
            }
          >
            <PreviewEmail
              data={data}
              draft={draft}
              audience={chosen.map((c) => c.name)}
              sample={preview.sample}
              at={preview.at}
              nobody={!chosen.length}
              onNext={() => setPreview((p) => p && { ...p, at: p.at + 1 })}
            />
          </DialogContent>
        )}
      </Dialog>

      <Dialog
        open={confirm !== null}
        onOpenChange={(o) => !o && !sending && setConfirm(null)}
      >
        {confirm && (
          <DialogContent
            title={`Send this email to ${plural(confirm.count, "member")}?`}
            description={`Each member gets their own copy with their first name filled in. Replies go to ${data.sender.email}.`}
            hideX={sending}
            onInteractOutside={(e) => sending && e.preventDefault()}
            onEscapeKeyDown={(e) => sending && e.preventDefault()}
            footer={
              <>
                <Button disabled={sending} onClick={() => setConfirm(null)}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  busy={sending}
                  onClick={() => void sendNow()}
                >
                  {sending ? "Sending…" : "Send email"}
                </Button>
              </>
            }
          >
            {failed && (
              <Flash variant="danger" className="mb-3">
                Couldn&apos;t send. Try again.
              </Flash>
            )}
            <ul className="rounded-md border border-border-default">
              {chosen.map((c) => (
                <li
                  key={c.id}
                  className="border-border-muted px-4 py-2 not-first:border-t"
                >
                  {c.name} · {plural(c.members, "member")}
                </li>
              ))}
            </ul>
            {summed > confirm.count && (
              <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                Members in more than one are emailed once.
              </p>
            )}
            {bounced.length > 0 && (
              <div className="mt-3 flex items-start gap-3 rounded-md border border-border-default px-4 py-3">
                <SquareAvatar
                  icon={CircleAlert}
                  size={32}
                  className="bg-danger-muted text-danger-fg shadow-none"
                />
                <div className="min-w-0">
                  <p className="font-semibold">{bounced.length} skipped</p>
                  <p className={cn("text-fg-muted", TYPE.small)}>
                    Their email bounces: {bouncedNames}.
                  </p>
                </div>
              </div>
            )}
          </DialogContent>
        )}
      </Dialog>
    </Page>
  );
}

/** The email as one member will get it. */
function PreviewEmail({
  data,
  draft,
  audience,
  sample,
  at,
  nobody,
  onNext,
}: {
  data: GroupEmailFormData;
  draft: Draft;
  audience: string[];
  sample: Recipient[];
  at: number;
  nobody: boolean;
  onNext: () => void;
}) {
  const member = sample[at % sample.length] ?? data.sender;
  return (
    <>
      <p className={cn("text-fg-muted", TYPE.small)}>
        {nobody ? (
          "Nobody is chosen yet, so this shows your own name."
        ) : (
          <>
            As {member.name} will get it.
            {sample.length > 1 && (
              <>
                {" "}
                <button type="button" onClick={onNext} className="text-link">
                  Show another member
                </button>
              </>
            )}
          </>
        )}
      </p>
      <div className="mt-3 overflow-hidden rounded-md border border-border-default">
        <dl className="grid gap-x-4 gap-y-1 p-4 md:grid-cols-[120px_minmax(0,1fr)]">
          <Header label="From">
            {data.fromName} &lt;{data.sendingEmail}&gt;
          </Header>
          <Header label="Reply to">
            {data.sender.name} &lt;{data.sender.email}&gt;
          </Header>
          <Header label="To">
            {nobody ? (
              <span className="text-fg-muted">(nobody chosen yet)</span>
            ) : (
              <>
                {member.name} &lt;{member.email}&gt;
              </>
            )}
          </Header>
          <Header label="Subject">
            {draft.subject.trim() || (
              <span className="text-fg-muted">(no subject yet)</span>
            )}
          </Header>
        </dl>
        <div
          className="border-t border-border-muted p-4 text-base leading-6 break-words"
          dangerouslySetInnerHTML={{
            __html: emailHtml(sanitizeRichText(draft.body), member.firstName),
          }}
        />
        <p
          className={cn(
            "mx-4 mb-4 border-t border-border-muted pt-4 text-fg-muted",
            TYPE.small,
          )}
        >
          {groupEmailFooter({
            sender: data.sender,
            audience: nobody ? [] : audience,
            app: data.app,
          })}
        </p>
      </div>
    </>
  );
}

function Header({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-fg-muted max-md:mt-2 max-md:first:mt-0">{label}</dt>
      <dd className="break-all">{children}</dd>
    </>
  );
}
