"use client";

import {
  Check,
  CircleAlert,
  Folder,
  Link as LinkIcon,
  LoaderCircle,
  Plus,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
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
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { LinkCheck } from "@/server/shared-files/check";
import { KIND_WORDS } from "@/server/shared-files/kinds";
import type { ActionResult } from "@/server/actions/define";
import { addFile, turnOnSharing } from "../actions";
import { KindSquare } from "../kind-icon";
import { loadPicker, pickFromDrive, type PickerSetup } from "./google-picker";

// Add file: the dialog's Link side. A pasted link is checked as a stranger
// would open it before "Add file" turns on, and people who hold a position
// with its own chapter Google account can fill the link with Google's file
// picker instead.

/** Checks a link through the route, so a slow check never holds up the next one. */
async function checkLink(input: {
  url: string;
  accessToken?: string;
}): Promise<ActionResult<LinkCheck>> {
  const response = await fetch("/api/shared-files/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  return (await response.json()) as ActionResult<LinkCheck>;
}

export type PositionAccount = { position: string; account: string };

const BLOCKED =
  "Your browser blocked Google's sign-in window. Allow pop-ups for this site, then try again.";
const FAILED = "Couldn't add the file. Try again.";

type Shown =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "done"; result: LinkCheck }
  /** The member can't add files anymore. */
  | { state: "cant" };

export function AddFileButton({
  accounts,
  picker,
  folderId,
}: {
  accounts: PositionAccount[];
  picker: PickerSetup | null;
  /** The folder files are added to; null is the top level. */
  folderId: string | null;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button
        variant="primary"
        className="max-md:flex-1"
        onClick={() => setOpen(true)}
      >
        <Plus aria-hidden className="text-white" />
        Add file
      </Button>
      {open && (
        <AddFileDialog
          accounts={accounts}
          picker={picker}
          folderId={folderId}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function CheckRow({
  icon: Icon,
  tone,
  title,
  detail,
  children,
}: {
  icon: LucideIcon;
  tone: "success" | "attention" | "danger";
  title: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2">
      <Icon
        aria-hidden
        className={cn(
          "mt-0.5 size-4 shrink-0",
          tone === "success" && "text-success-fg",
          tone === "attention" && "text-attention-fg",
          tone === "danger" && "text-danger-fg",
        )}
      />
      <div className="min-w-0 flex-1">
        <p>{title}</p>
        {detail && <p className={cn("text-fg-muted", TYPE.small)}>{detail}</p>}
        {children}
      </div>
    </div>
  );
}

const FAILURES: Record<
  "sign-in" | "not-shared" | "not-found" | "unreachable" | "not-a-link",
  [string, string]
> = {
  "sign-in": [
    "It asks people to sign in.",
    "Share it so anyone with the link can view, then paste it again.",
  ],
  "not-shared": [
    "Only people given access can open it.",
    "HQ can turn on link sharing for you, or you can do it in Google Drive.",
  ],
  "not-found": [
    "That page doesn't exist.",
    "Check the link, or ask whoever sent it for a new one.",
  ],
  unreachable: ["HQ couldn't reach it.", "Check the link and try again."],
  "not-a-link": [
    "That isn't a link.",
    "Paste a whole address, starting with https://.",
  ],
};

function AddFileDialog({
  accounts,
  picker,
  folderId,
  onClose,
}: {
  accounts: PositionAccount[];
  picker: PickerSetup | null;
  folderId: string | null;
  onClose: () => void;
}) {
  // One id for this dialog, so a double submit adds one file.
  const [id] = useState(() => crypto.randomUUID());
  const [link, setLink] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown>({ state: "idle" });
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [turningOn, setTurningOn] = useState(false);
  const [opening, setOpening] = useState(false);
  // Which check's answer is the one to show, and which link was last checked.
  const latest = useRef(0);
  const checked = useRef("");

  const canPick = picker !== null && accounts.length > 0;
  useEffect(() => {
    // So Google's picker opens at once when it's chosen.
    if (canPick) loadPicker(picker).catch(() => {});
  }, [canPick, picker]);

  async function runCheck(value: string, accessToken: string | null) {
    const run = ++latest.current;
    checked.current = value;
    setShown({ state: "checking" });
    const show = (next: Shown) => {
      if (run === latest.current) setShown(next);
    };
    try {
      const result = await within15s(
        checkLink({ url: value, accessToken: accessToken ?? undefined }),
        { read: true },
      );
      if (run !== latest.current) return;
      if (result.ok) {
        const found = result.data;
        if (found.status === "passed") setName(found.file.title);
        if (found.status === "wrong-account") setLink("");
        show({ state: "done", result: found });
      } else if (result.error === "invalid-input") {
        show({ state: "done", result: { status: "not-a-link" } });
      } else {
        show({ state: "cant" });
      }
    } catch {
      show({ state: "done", result: { status: "unreachable" } });
    }
  }

  function change(value: string, pasted: boolean) {
    latest.current++;
    checked.current = "";
    setLink(value);
    setToken(null);
    setShown({ state: "idle" });
    if (pasted && value.trim()) void runCheck(value, null);
  }

  async function choose(account: string) {
    if (!picker) return;
    setOpening(true);
    try {
      const result = await pickFromDrive(picker, account);
      if (result.picked) {
        setToken(result.picked.accessToken);
        setLink(result.picked.url);
        await runCheck(result.picked.url, result.picked.accessToken);
      } else if (result.why === "blocked") {
        toast.error(BLOCKED);
      }
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Google's file picker didn't open. Try again.");
    } finally {
      setOpening(false);
    }
  }

  async function turnOn() {
    if (!token) return;
    setTurningOn(true);
    try {
      const result = await within15s(
        turnOnSharing({ url: link, accessToken: token }),
      );
      if (result.ok) {
        if (result.data.status === "passed") setName(result.data.file.title);
        setShown({ state: "done", result: result.data });
      } else {
        setShown({ state: "cant" });
      }
    } catch {
      setShown({ state: "done", result: { status: "unreachable" } });
    } finally {
      setTurningOn(false);
    }
  }

  async function add(e: FormEvent) {
    e.preventDefault();
    if (shown.state !== "done" || shown.result.status !== "passed") return;
    if (!name.trim()) {
      setNameError("Give the file a name.");
      return;
    }
    setNameError(undefined);
    setAdding(true);
    try {
      const result = await within15s(
        addFile({
          id,
          url: link,
          name,
          accessToken: token ?? undefined,
          folderId,
        }),
      );
      if (result.ok) {
        toast.success(`Added ${name.trim()}. Members were notified.`);
        onClose();
      } else if (result.error === "invalid-input") {
        if (result.fieldErrors.name) setNameError(result.fieldErrors.name[0]);
        else await runCheck(link, token);
      } else {
        setShown({ state: "cant" });
      }
    } catch {
      toast.error(FAILED);
    } finally {
      setAdding(false);
    }
  }

  const result = shown.state === "done" ? shown.result : null;
  const passed = result?.status === "passed" ? result : null;
  const busy = adding || turningOn || opening;
  const interrupt = (e: Event) => busy && e.preventDefault();

  function showIt(fileId: string) {
    onClose();
    // After the dialog is gone, so the list is what scrolls.
    setTimeout(() => {
      const row = [
        document.getElementById(`file-${fileId}`),
        document.getElementById(`file-row-${fileId}`),
      ].find((el) => el && el.getClientRects().length > 0);
      row?.scrollIntoView({ block: "center" });
    }, 0);
  }

  const chooseLabel = (
    <>
      {opening ? (
        <LoaderCircle
          aria-hidden
          className="animate-spin motion-reduce:animate-none"
        />
      ) : (
        <Folder aria-hidden />
      )}
      {opening ? "Opening Google Drive…" : "Choose from Google Drive"}
    </>
  );

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        title="Add file"
        onInteractOutside={interrupt}
        onEscapeKeyDown={interrupt}
        hideX={shown.state === "cant"}
        footer={
          shown.state === "cant" ? (
            <Button onClick={onClose}>Close</Button>
          ) : (
            <>
              <DialogClose asChild>
                <Button disabled={busy}>Cancel</Button>
              </DialogClose>
              {result?.status === "not-shared" ? (
                <Button variant="primary" busy={turningOn} onClick={turnOn}>
                  {turningOn ? "Turning on…" : "Turn on link sharing"}
                </Button>
              ) : (
                <Button
                  type="submit"
                  form="add-file-form"
                  variant="primary"
                  busy={adding}
                  disabled={!passed}
                >
                  {adding ? "Adding…" : "Add file"}
                </Button>
              )}
            </>
          )
        }
      >
        <form
          id="add-file-form"
          noValidate
          onSubmit={add}
          className="flex flex-col gap-4"
        >
          {shown.state === "cant" && (
            <Flash variant="danger">
              <span className="block font-semibold">
                You can&apos;t add files right now.
              </span>
              <span className="block">
                Ask an admin if you think you should.
              </span>
            </Flash>
          )}
          {shown.state !== "cant" && (
            <div>
              <Field id="file-link" label="Link">
                {(props) => (
                  <div className="relative">
                    <LinkIcon
                      aria-hidden
                      className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
                    />
                    <input
                      {...props}
                      type="text"
                      inputMode="url"
                      autoComplete="off"
                      autoFocus
                      value={link}
                      maxLength={2048}
                      placeholder="Paste a link to a file or page"
                      onChange={(e) =>
                        change(
                          e.target.value,
                          (e.nativeEvent as InputEvent).inputType ===
                            "insertFromPaste",
                        )
                      }
                      onBlur={() => {
                        if (link.trim() && link !== checked.current) {
                          void runCheck(link, token);
                        }
                      }}
                      className={cn(fieldClass(), "pl-9")}
                    />
                  </div>
                )}
              </Field>
              {canPick && (
                <div className="mt-2">
                  {accounts.length === 1 ? (
                    <Button
                      variant="invisible"
                      disabled={busy}
                      onClick={() => void choose(accounts[0]!.account)}
                    >
                      {chooseLabel}
                    </Button>
                  ) : (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="invisible" disabled={busy}>
                          {chooseLabel}
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start" className="w-66">
                        {accounts.map((a) => (
                          <DropdownMenuItem
                            key={a.account}
                            onSelect={() => void choose(a.account)}
                            className="h-auto py-1"
                          >
                            <span className="min-w-0">
                              <span className="block truncate">
                                {a.position}
                              </span>
                              <span
                                className={cn(
                                  "block truncate text-fg-muted",
                                  TYPE.small,
                                )}
                              >
                                {a.account}
                              </span>
                            </span>
                          </DropdownMenuItem>
                        ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </div>
              )}
            </div>
          )}

          {shown.state === "checking" && (
            <p className="flex items-center gap-2 text-fg-muted">
              <LoaderCircle
                aria-hidden
                className="size-4 animate-spin motion-reduce:animate-none"
              />
              Checking the link…
            </p>
          )}

          {passed && (
            <>
              <div className="flex flex-col gap-4">
                <div className="flex items-center gap-3">
                  <KindSquare kind={passed.file.kind} />
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate", TYPE.itemTitle)}>
                      {passed.file.title}
                    </span>
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      {`${KIND_WORDS[passed.file.kind]} · ${passed.file.site}`}
                    </span>
                  </span>
                </div>
                <div className="flex flex-col gap-2">
                  <CheckRow
                    icon={Check}
                    tone="success"
                    title="Anyone can open it"
                    detail={passed.turnedOn ? "Turned on by HQ." : undefined}
                  />
                  {passed.outsideDrive && (
                    <CheckRow
                      icon={CircleAlert}
                      tone="attention"
                      title="This file isn't in the chapter's Drive."
                      detail="If its owner deletes it or stops sharing it, it stops opening."
                    />
                  )}
                </div>
              </div>
              <Field
                id="file-name"
                label="Name in HQ"
                hint="Only changes the name in HQ."
                error={nameError}
              >
                {(props) => (
                  <input
                    {...props}
                    value={name}
                    maxLength={200}
                    onChange={(e) => setName(e.target.value)}
                    className={fieldClass(nameError)}
                  />
                )}
              </Field>
              <p className={cn("text-fg-muted", TYPE.small)}>
                Every member gets a notification.
              </p>
            </>
          )}

          {result &&
            result.status in FAILURES &&
            (() => {
              const [first, second] =
                FAILURES[result.status as keyof typeof FAILURES];
              return (
                <CheckRow
                  icon={CircleAlert}
                  tone="danger"
                  title={first}
                  detail={second}
                />
              );
            })()}

          {result?.status === "already-added" && (
            <CheckRow
              icon={CircleAlert}
              tone="danger"
              title="It's already in shared files."
              detail={`Added by ${result.addedBy} on ${result.addedOn}.`}
            >
              <button
                type="button"
                onClick={() => showIt(result.id)}
                className={cn("mt-1 text-link", TYPE.small)}
              >
                Show it
              </button>
            </CheckRow>
          )}

          {result?.status === "wrong-account" && (
            // Placeholder copy, not yet worded by the designer.
            <CheckRow
              icon={CircleAlert}
              tone="danger"
              title="That isn't one of your position accounts."
              detail={`Choose the file again signed in as ${result.accounts.join(" or ")}.`}
            />
          )}
        </form>
      </DialogContent>
    </Dialog>
  );
}
