"use client";

import { Braces, CircleAlert, Eye, Mail, Reply } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { withUndo } from "@/components/ui/undo";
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
  emailHtml,
  FIRST_NAME,
  groupEmailFooter,
  messageProblem,
  NOBODY,
} from "@/lib/group-email";
import {
  bringsOthers,
  builtOn,
  covering,
  pickedTypes,
  reachedLine,
} from "@/lib/included-types";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { lastingError } from "@/lib/lasting-error";
import { sanitizeRichText } from "@/lib/rich-text";
import { useHydrated } from "@/lib/use-media";
import { cn, noAnswer, within15s } from "@/lib/utils";
import type {
  GroupChoice,
  GroupEmailFormData,
  groupEmailPreview,
  Recipient,
} from "@/server/group-email";
import { Page } from "../../../_shell/page-frame";
import { actionBar, plural } from "../../groups/parts";
import * as actions from "../actions";
import { Fact } from "../parts";

// New email: the audience, subject and message, where it comes from and
// where replies go, then Preview or Send. What's typed is kept on this device
// until it's sent or discarded.

const START = `<p>Hi ${FIRST_NAME},</p><p><br></p>`;

type Draft = { id: string; chosen: string[]; subject: string; body: string };
type Coverage = Awaited<ReturnType<typeof groupEmailPreview>>;
type Errors = Partial<Record<"audience" | "subject" | "body", string>>;
/** Each one's field, by id. */
const FIELD = {
  audience: "group-email-to",
  subject: "group-email-subject",
  body: "group-email-message",
};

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
  detail: `${[KIND[c.kind], c.group].filter(Boolean).join(" · ")} · ${plural(c.members, "member")}${c.kind === "saved-filter" ? " now" : ""}`,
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

const countedAnswered = lastingError(
  "Couldn't count who it goes to. Try again.",
);
const countedUnanswered = lastingError(
  "Couldn't count who it goes to. Check your connection and try again.",
);
const notCounted = {
  show: (error: unknown) =>
    (noAnswer(error) ? countedUnanswered : countedAnswered).show(),
  clear() {
    countedAnswered.clear();
    countedUnanswered.clear();
  },
};

const noUploads: UploadImage = async () => ({
  ok: false,
  reason:
    "Images can't be added to group emails yet. Send the email without one.",
});

/** Who the chosen cover now, counted by the server. */
async function cover(chosen: GroupChoice[]): Promise<Coverage> {
  const result = await within15s(actions.cover(audienceOf(chosen)), {
    read: true,
  });
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

/** How many get a copy of what's covered. */
const copies = (c: Coverage) => c.count - c.bounced.length - c.noEmail.length;

/** "A, B" up to five names, then "and 3 more". */
const upToFive = (people: { name: string }[]) => {
  const names = people.map((p) => p.name);
  return names.length > 5
    ? `${names.slice(0, 5).join(", ")} and ${names.length - 5} more`
    : names.join(", ");
};

/** Waits for the browser, which alone holds the draft. */
export function EmailForm(props: {
  data: GroupEmailFormData;
  memberId: string;
}) {
  // The app keeps a page it left as it was, and shows it again: still sending
  // the last email, or with older words than the draft. So each time it's
  // shown the form starts over from the draft on this device, which is empty
  // once it's sent.
  const [visit, setVisit] = useState(0);
  const shown = useRef(false);
  useLayoutEffect(() => {
    if (shown.current) setVisit((v) => v + 1);
    shown.current = true;
  }, []);
  // Without JavaScript this is as far as the form gets: the draft lives in the
  // browser.
  if (!useHydrated()) {
    return (
      <Page title="New email" width="form">
        <noscript>
          <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
            Group email needs JavaScript. Turn it on in your browser to write
            and send an email.
          </p>
        </noscript>
      </Page>
    );
  }
  return <Form key={visit} {...props} />;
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
  const focusRefused = useRefusedField();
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
  const stored = useRef(draft);

  // In the picker's order; a draft can hold something deleted since.
  const chosen = data.choices.filter((c) => draft.chosen.includes(c.id));
  const chosenKey = chosen.map((c) => c.id).join(",");
  const types = useMemo(
    () =>
      data.choices
        .filter((c) => c.kind === "account-type")
        .map((c) => ({
          id: c.id,
          plural: c.name,
          chain: c.chain,
          count: c.members,
        })),
    [data.choices],
  );
  const chosenIds = chosen.map((c) => c.id);
  const pickables = pickedTypes(data.choices.map(pickable), types, chosenIds);

  useEffect(() => {
    // Only what changed here: shown again, this could be older than the draft
    // another visit has kept since.
    if (sent.current || stored.current === draft) return;
    stored.current = draft;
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
    cover(data.choices.filter((c) => ids.includes(c.id))).then(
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
    // One saved filter at a time, as the picker says: another replaces it.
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
    toast(
      "Draft discarded.",
      withUndo(() => restore(before)),
    );
  };

  async function askToSend() {
    const found: Errors = {};
    if (!chosen.length) found.audience = "Choose who gets this email.";
    if (!draft.subject.trim()) found.subject = "Add a subject.";
    const message = messageProblem(draft.body);
    if (message) found.body = message;
    setErrors(found);
    const wrong = Object.keys(found) as (keyof Errors)[];
    if (wrong.length) return focusField(...wrong.map((k) => FIELD[k]));
    notCounted.clear();
    setCounting("send");
    try {
      setFailed(false);
      const now = await cover(chosen);
      if (copies(now)) setConfirm(now);
      else {
        setErrors({ audience: NOBODY });
        focusRefused(FIELD.audience);
      }
    } catch (error) {
      notCounted.show(error);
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
        actions.send({
          id: draft.id,
          subject: draft.subject,
          body: draft.body,
          audience,
          savedFilterId,
        }),
      );
      if (result.ok) {
        sent.current = true;
        if (result.data.changed) {
          // An earlier try got through and only its answer was lost. What's
          // written now is a new email, for them to send from New email.
          localStorage.setItem(
            key,
            JSON.stringify({ ...draft, id: crypto.randomUUID() }),
          );
          router.push(`/group-email/${result.data.id}?changed=1`);
          return;
        }
        localStorage.removeItem(key);
        toast.success(`Sending to ${plural(copies(confirm), "member")}.`);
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
        focusRefused(
          ...(["audience", "subject", "body"] as const)
            .filter((k) => result.fieldErrors[k])
            .map((k) => FIELD[k]),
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
      notCounted.clear();
      setCounting("preview");
      try {
        sample = (await cover(chosen)).sample;
      } catch (error) {
        // Without a count there's no telling who gets it, or that nobody does.
        setCounting(null);
        notCounted.show(error);
        return;
      }
      setCounting(null);
    }
    setPreview({ sample, at: 0 });
  }

  const problems = Object.values(errors).filter(Boolean).length;
  const audienceError =
    errors.audience ?? (covered && !copies(covered) ? NOBODY : undefined);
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
              id={FIELD.audience}
              describedBy={audienceError && "group-email-to-error"}
              error={audienceError}
              members={pickables}
              chosen={chosenIds}
              onChange={choose}
              label="To"
              title="To"
              placeholder="Search saved filters, account types, groups and positions"
              chosenDetail
              headingNotes={{ "saved-filter": "One saved filter at a time." }}
              summary={`${chosen.length} chosen${covered ? ` · Covers ${plural(covered.count, "member")}` : ""}`}
            />
          </div>
          {audienceError ? (
            <FieldError id="group-email-to-error">{audienceError}</FieldError>
          ) : (
            covered && (
              <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                Covers {plural(covered.count, "member")}
                {covered.bounced.length > 0 &&
                  `. ${covered.bounced.length} will be skipped because their email bounces.`}
                {covered.noEmail.length > 0 &&
                  `${covered.bounced.length ? "" : "."} ${plural(covered.noEmail.length, "member")} ${covered.noEmail.length === 1 ? "has" : "have"} no email, so they won't get it.`}
                {bringsOthers(types, chosenIds) &&
                  `${covered.bounced.length || covered.noEmail.length ? "" : "."} To leave a type out, choose groups or positions instead.`}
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
            {(props) => (
              <RichTextEditor
                key={editorKey}
                describedBy={props["aria-describedby"]}
                error={errors.body}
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
            className="max-lg:h-11 max-md:flex-1 md:max-lg:h-11"
          >
            Send
          </Button>
          <Button
            busy={counting === "preview"}
            disabled={counting !== null}
            onClick={() => void openPreview()}
            className="max-lg:h-11 md:max-lg:h-11"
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
              audience={reachedLine(
                types,
                chosenIds,
                chosen
                  .filter((c) => c.kind !== "account-type")
                  .map((c) => c.called),
              )}
              sample={preview.sample}
              at={preview.at}
              chosen={chosen.length > 0}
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
            title={`Send this email to ${plural(copies(confirm), "member")}?`}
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
                  {[c.name, c.group].filter(Boolean).join(" · ")} ·{" "}
                  {covering(builtOn(types, c.id), plural(c.members, "member"))}
                </li>
              ))}
            </ul>
            {chosen.length > 1 && summed > confirm.count && (
              <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                Members in more than one are emailed once.
              </p>
            )}
            {copies(confirm) < confirm.count && (
              <div className="mt-3 flex items-start gap-3 rounded-md border border-border-default px-4 py-3">
                <SquareAvatar
                  icon={CircleAlert}
                  size={32}
                  className="bg-danger-muted text-danger-fg shadow-none"
                />
                <div className="min-w-0">
                  <p className="font-semibold">
                    {confirm.count - copies(confirm)} skipped
                  </p>
                  {confirm.bounced.length > 0 && (
                    <p className={cn("text-fg-muted", TYPE.small)}>
                      Their email bounces: {upToFive(confirm.bounced)}.
                    </p>
                  )}
                  {confirm.noEmail.length > 0 && (
                    <p className={cn("text-fg-muted", TYPE.small)}>
                      No email: {upToFive(confirm.noEmail)}.
                    </p>
                  )}
                </div>
              </div>
            )}
          </DialogContent>
        )}
      </Dialog>
    </Page>
  );
}

/**
 * The email as one member will get it, or with the officer's own name while
 * there's no one to show.
 */
function PreviewEmail({
  data,
  draft,
  audience,
  sample,
  at,
  chosen,
  onNext,
}: {
  data: GroupEmailFormData;
  draft: Draft;
  audience: string;
  sample: Recipient[];
  at: number;
  /** Whether anyone is chosen, even if none of them can get it. */
  chosen: boolean;
  onNext: () => void;
}) {
  const member = sample[at % sample.length];
  const { firstName } = member ?? data.sender;
  return (
    <>
      <p className={cn("text-fg-muted", TYPE.small)}>
        {!member ? (
          `${chosen ? "Nobody chosen can get this email" : "Nobody is chosen yet"}, so this shows your own name.`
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
            {data.fromName}{" "}
            {data.sendingEmail ? (
              <>&lt;{data.sendingEmail}&gt;</>
            ) : (
              <span className="text-fg-muted">
                (its address isn&apos;t available yet)
              </span>
            )}
          </Header>
          <Header label="Reply to">
            {data.sender.name} &lt;{data.sender.email}&gt;
          </Header>
          <Header label="To">
            {!member ? (
              <span className="text-fg-muted">
                {chosen ? "(nobody)" : "(nobody chosen yet)"}
              </span>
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
            __html: emailHtml(sanitizeRichText(draft.body), firstName),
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
            audience: member ? audience : "",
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
