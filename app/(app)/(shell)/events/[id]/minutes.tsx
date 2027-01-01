"use client";

import {
  Check,
  CircleAlert,
  Ellipsis,
  ExternalLink,
  FileText,
} from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { pickMinutes, type PickerSetup } from "@/lib/google-picker";
import { isSignedOut } from "@/lib/signed-out";
import { cn, within15s } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import type { MinutesCheck } from "@/server/actions/event-minutes";
import {
  CheckingLink,
  CheckRow,
  FoundFile,
  LinkFailure,
  LinkField,
  useLinkCheck,
  type PositionAccount,
} from "../../files/link-check";
import { link, turnOnSharing, unlink } from "./minutes-actions";

// The event page's minutes: the box everyone who can see the event gets once
// they're linked, and linking, changing and unlinking them.

/** What linking needs, for someone who may link this event's minutes. */
export type MinutesLinking = {
  eventId: string;
  /** The position accounts the member holds, for Google's file picker. */
  accounts: PositionAccount[];
  picker: PickerSetup | null;
};

export type MinutesShown = {
  url: string;
  name: string;
  /** When the Doc last changed, in full and as phones say it; null when Google hasn't said. */
  updated: { full: string; short: string } | null;
  linkedBy: string | null;
  unavailable: boolean;
};

const members = (n: number) => `${n} ${n === 1 ? "member" : "members"}`;
const told = (n: number) =>
  n === 0 ? "" : ` ${members(n)} ${n === 1 ? "was" : "were"} notified.`;

// Set while minutes are being linked, so the box scrolls into view once the
// page shows them. The page can change before or after the dialog hears that
// it worked, so the box looks for itself.
const linked = { show: false };

function Box({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  // The page draws the box in two places, one for desktop.
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "overflow-hidden rounded-md border border-border-default bg-canvas",
        className,
      )}
    >
      <div className="flex min-h-12 items-center border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h2 id={id} className={TYPE.sectionTitle}>
          Minutes
        </h2>
      </div>
      {children}
    </section>
  );
}

export function MinutesBox({
  minutes,
  linking,
  className,
}: {
  minutes: MinutesShown;
  /** For someone who may change them; null for everyone else. */
  linking: MinutesLinking | null;
  className?: string;
}) {
  const { name, unavailable, updated, linkedBy } = minutes;
  const Icon = unavailable ? CircleAlert : FileText;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Only the one of the page's two boxes that shows at this width.
    if (!linked.show || !box.current?.getClientRects().length) return;
    linked.show = false;
    box.current.scrollIntoView({ block: "center" });
  }, [minutes.url]);
  const words = (
    <>
      <span className={cn("block break-words", TYPE.itemTitle)}>{name}</span>
      {unavailable ? (
        <StatusLabel variant="danger" className="mt-0.5">
          No longer available
        </StatusLabel>
      ) : (
        <span className={cn("block text-fg-muted", TYPE.small)}>
          Google Doc
          {updated && (
            <>
              {" · Updated "}
              <span className="whitespace-nowrap page-md:hidden">
                {updated.short}
              </span>
              <span className="hidden whitespace-nowrap page-md:inline">
                {updated.full}
              </span>
            </>
          )}
        </span>
      )}
      {linkedBy && (
        <span className={cn("block text-fg-muted", TYPE.small)}>
          Linked by {linkedBy}
        </span>
      )}
      {unavailable && linking && (
        <span className={cn("mt-1 block text-fg-muted", TYPE.small)}>
          Google can&apos;t open it anymore. Fix its sharing in Drive, or change
          the minutes.
        </span>
      )}
    </>
  );
  return (
    <Box className={className}>
      <div
        ref={box}
        className="relative flex flex-wrap items-center gap-3 px-4 py-3"
      >
        <span
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-md page-lg:size-8",
            unavailable
              ? "bg-danger-muted"
              : "bg-canvas-subtle outline-1 -outline-offset-1 outline-border-muted",
          )}
        >
          <Icon
            aria-hidden
            className={cn(
              "size-4",
              unavailable ? "text-danger-fg" : "text-fg-muted",
            )}
          />
        </span>
        {unavailable ? (
          <div className="min-w-20 flex-1">{words}</div>
        ) : (
          <a
            href={minutes.url}
            target="_blank"
            rel="noopener noreferrer"
            className="min-w-20 flex-1 text-fg-default no-underline after:absolute after:inset-0"
          >
            {words}
          </a>
        )}
        {linking ? (
          <MinutesMenu name={name} linking={linking} />
        ) : (
          !unavailable && (
            <ExternalLink
              aria-hidden
              className="size-4 shrink-0 text-fg-muted"
            />
          )
        )}
      </div>
    </Box>
  );
}

/** Only the minutes failed to load; the rest of the page works. */
export function MinutesFailed({ className }: { className?: string }) {
  const router = useRouter();
  return (
    <Box className={className}>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <p className="text-fg-muted">Couldn&apos;t load the minutes.</p>
        <Button onClick={() => router.refresh()}>Try again</Button>
      </div>
    </Box>
  );
}

function MinutesMenu({
  name,
  linking,
}: {
  name: string;
  linking: MinutesLinking;
}) {
  const [open, setOpen] = useState<"change" | "unlink" | null>(null);
  const close = () => setOpen(null);
  return (
    <>
      {/* Not modal: a modal menu hides the rest of the page from screen readers. */}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="invisible"
            size="icon"
            aria-label={`More for ${name}`}
            className="relative shrink-0"
          >
            <Ellipsis aria-hidden className="text-fg-muted" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setOpen("change")}>
            Change minutes…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-danger-fg"
            onSelect={() => setOpen("unlink")}
          >
            Unlink…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {open === "change" && (
        <LinkMinutesDialog changing linking={linking} onClose={close} />
      )}
      {open === "unlink" && (
        <UnlinkDialog eventId={linking.eventId} onClose={close} />
      )}
    </>
  );
}

function UnlinkDialog({
  eventId,
  onClose,
}: {
  eventId: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<"failed" | "cant" | null>(null);
  const cant = problem === "cant";

  async function confirm() {
    setSaving(true);
    setProblem(null);
    try {
      const result = await within15s(unlink({ eventId }));
      if (result.ok) {
        toast.success("Minutes unlinked.");
        onClose();
      } else if (result.error === "not-found") {
        // Someone else unlinked them, or the event is out of reach now: the
        // page as it is says which.
        onClose();
        router.refresh();
      } else {
        setProblem(result.error === "forbidden" ? "cant" : "failed");
      }
    } catch {
      setProblem("failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent
        title="Unlink the minutes?"
        description="They leave this event's page. The Doc stays in Google Drive, and nobody is notified."
        hideX={cant}
        footerWeight="equal"
        footer={
          cant ? (
            <Button onClick={onClose}>Close</Button>
          ) : (
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={saving}
                onClick={() => void confirm()}
              >
                {saving ? "Unlinking…" : "Unlink"}
              </Button>
            </>
          )
        }
      >
        {cant && <CantFlash what="unlink" />}
        {problem === "failed" && <FailedFlash what="unlink" />}
      </DialogContent>
    </Dialog>
  );
}

type Change = "link" | "change" | "unlink";

function FailedFlash({ what }: { what: Change }) {
  return (
    <Flash variant="danger">Couldn&apos;t {what} the minutes. Try again.</Flash>
  );
}

/** For someone who lost the right to since the page loaded. */
function CantFlash({ what }: { what: Change }) {
  return (
    <Flash variant="danger">
      <span className="block font-semibold">
        You can&apos;t {what} minutes right now.
      </span>
      <span className="block">Ask an admin for access.</span>
    </Flash>
  );
}

/** The "Link minutes" button and its dialog. */
export function LinkMinutesButton({
  linking,
  variant,
  className,
}: {
  linking: MinutesLinking;
  variant: "default" | "invisible";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant={variant}
        onClick={() => setOpen(true)}
        className={cn("page-lg:w-full page-lg:justify-start", className)}
      >
        <FileText aria-hidden />
        Link minutes
      </Button>
      {open && (
        <LinkMinutesDialog linking={linking} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

/** Checks a link through the route, so a slow check never holds up the next one. */
async function checkMinutes(
  input: Record<string, unknown>,
): Promise<ActionResult<MinutesCheck>> {
  const response = await fetch("/api/event-minutes/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await response.json()) as ActionResult<MinutesCheck>;
}

const PROBLEMS: Record<string, [string, string]> = {
  "not-a-doc": [
    "Minutes have to be a Google Doc.",
    "Paste a link to a Doc, or make one from this file in Google Drive.",
  ],
  "outside-drive": [
    "This Doc isn't in the chapter's Drive.",
    "Minutes must be in a chapter shared drive. Move the Doc there, or ask someone with a chapter Google account to copy it there.",
  ],
  "already-linked": [
    "These are already this event's minutes.",
    "Paste a link to a different Doc.",
  ],
};

export function LinkMinutesDialog({
  linking,
  changing = false,
  onClose,
}: {
  linking: MinutesLinking;
  /** The event has minutes, which the new ones replace. */
  changing?: boolean;
  onClose: () => void;
}) {
  const { eventId, accounts, picker } = linking;
  const [saving, setSaving] = useState(false);
  const field = useLinkCheck<MinutesCheck>({
    check: (input) => checkMinutes({ ...input, eventId }),
    share: (input) => turnOnSharing({ ...input, eventId }),
    pick: pickMinutes,
  });
  // The link that didn't save, so the message goes once the link changes.
  const [failed, setFailed] = useState<string | null>(null);
  const what = changing ? "change" : "link";
  const { result, shown, turningOn } = field;
  const passed = result?.status === "passed" ? result : null;
  const busy = saving || turningOn || field.opening;
  const cant = shown.state === "cant";
  const interrupt = (e: Event) => busy && e.preventDefault();

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!passed || busy) return;
    setSaving(true);
    setFailed(null);
    linked.show = true;
    try {
      const saved = await within15s(
        link({ eventId, url: field.link, accessToken: field.accessToken }),
      );
      if (saved.ok) {
        const { changed, notified } = saved.data;
        toast.success(
          `${changed ? "Minutes changed." : "Minutes linked."}${told(notified)}`,
        );
        onClose();
      } else if (saved.error === "invalid-input") {
        linked.show = false;
        await field.again();
      } else {
        linked.show = false;
        // Signed out, the form stays, to come back to.
        if (!isSignedOut(saved)) field.cant();
      }
    } catch {
      linked.show = false;
      setFailed(field.link);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent
        title={changing ? "Change minutes" : "Link minutes"}
        onInteractOutside={interrupt}
        onEscapeKeyDown={interrupt}
        hideX={cant}
        footer={
          cant ? (
            <Button onClick={onClose}>Close</Button>
          ) : (
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Cancel</Button>
              </DialogClose>
              {result?.status === "not-shared" ? (
                <Button
                  variant="primary"
                  busy={turningOn}
                  onClick={field.turnOn}
                >
                  {turningOn ? "Turning on…" : "Turn on link sharing"}
                </Button>
              ) : (
                <Button
                  type="submit"
                  form="link-minutes-form"
                  variant="primary"
                  busy={saving}
                  disabled={!passed}
                >
                  {saving
                    ? "Linking…"
                    : changing
                      ? "Link these minutes"
                      : "Link minutes"}
                </Button>
              )}
            </>
          )
        }
      >
        <form
          id="link-minutes-form"
          noValidate
          onSubmit={save}
          className="flex flex-col gap-3"
        >
          {failed !== null && failed === field.link && !cant && (
            <FailedFlash what={what} />
          )}
          {cant ? (
            <CantFlash what={what} />
          ) : (
            <LinkField
              id="minutes-link"
              placeholder="Paste a link to a Google Doc"
              field={field}
              accounts={accounts}
              picker={picker}
              busy={busy}
            />
          )}

          {shown.state === "checking" && <CheckingLink />}

          {passed && (
            <>
              <FoundFile
                kind="doc"
                title={passed.doc.name}
                site="docs.google.com"
              />
              <div className="flex flex-col gap-2">
                <CheckRow icon={Check} tone="success" title="A Google Doc" />
                <CheckRow
                  icon={Check}
                  tone="success"
                  title="In the chapter's Drive or a shared drive"
                />
                <CheckRow
                  icon={Check}
                  tone="success"
                  title="Anyone can open it"
                  detail={passed.turnedOn ? "Turned on by the app." : undefined}
                />
              </div>
              <div className={cn("text-fg-muted", TYPE.small)}>
                {passed.replaces && <p>Replaces {passed.replaces}.</p>}
                {passed.notifies > 0 && (
                  <p>
                    {members(passed.notifies)} who can see this event{" "}
                    {passed.notifies === 1 ? "gets" : "get"} a notification.
                  </p>
                )}
              </div>
            </>
          )}

          {result && <LinkFailure result={result} more={PROBLEMS} />}
        </form>
      </DialogContent>
    </Dialog>
  );
}
