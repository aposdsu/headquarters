"use client";

import {
  CircleAlert,
  Folder,
  Link as LinkIcon,
  LoaderCircle,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import {
  loadPicker,
  type PickerSetup,
  type PickResult,
} from "@/lib/google-picker";
import { isSignedOut } from "@/lib/signed-out";
import { cn, within15s } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import { KIND_WORDS, type FileKind } from "@/server/shared-files/kinds";
import { KindSquare } from "./kind-icon";

// A link checked as a stranger would open it, before the dialog's green button
// turns on: the field, Google's file picker for people who hold a position
// with its own chapter Google account, and what the check found. Add file and
// Link minutes both use it.

export type PositionAccount = { position: string; account: string };
type LinkInput = { url: string; accessToken?: string };

/** What a check answers however it goes: the link isn't one, or HQ got no answer. */
type NoAnswer = { status: "not-a-link" | "unreachable" };

type Shown<R> =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "done"; result: R | NoAnswer }
  /** The member can't do this anymore. */
  | { state: "cant" };

const BLOCKED =
  "Your browser blocked Google's sign-in window. Allow pop-ups for this site, then try again.";

export function useLinkCheck<R extends { status: string }>({
  check,
  share,
  pick,
  onFound,
}: {
  /** Checks a link through a route, so a slow check never holds up the next one. */
  check: (input: LinkInput) => Promise<ActionResult<R>>;
  /** Turns on link sharing for a file picked with Google's picker, and checks it again. */
  share: (input: LinkInput) => Promise<ActionResult<R>>;
  pick: (setup: PickerSetup, account: string) => Promise<PickResult>;
  onFound?: (found: R) => void;
}) {
  const [link, setLink] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [shown, setShown] = useState<Shown<R>>({ state: "idle" });
  const [turningOn, setTurningOn] = useState(false);
  const [opening, setOpening] = useState(false);
  // Which check's answer is the one to show, and which link was last checked.
  const latest = useRef(0);
  const checked = useRef("");

  async function run(value: string, accessToken: string | null) {
    const mine = ++latest.current;
    checked.current = value;
    setShown({ state: "checking" });
    const show = (next: Shown<R>) => {
      if (mine === latest.current) setShown(next);
    };
    try {
      const result = await within15s(
        check({ url: value, accessToken: accessToken ?? undefined }),
        { read: true },
      );
      if (mine !== latest.current) return;
      if (result.ok) {
        if (result.data.status === "wrong-account") setLink("");
        onFound?.(result.data);
        show({ state: "done", result: result.data });
      } else if (result.error === "invalid-input") {
        show({ state: "done", result: { status: "not-a-link" } });
      } else if (isSignedOut(result)) {
        // Unchecked again, so leaving the field checks it once they're back.
        checked.current = "";
        show({ state: "idle" });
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
    if (pasted && value.trim()) void run(value, null);
  }

  async function choose(setup: PickerSetup, account: string) {
    setOpening(true);
    try {
      const result = await pick(setup, account);
      if (result.picked) {
        setToken(result.picked.accessToken);
        setLink(result.picked.url);
        await run(result.picked.url, result.picked.accessToken);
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
      const result = await within15s(share({ url: link, accessToken: token }), {
        read: true,
      });
      if (result.ok) {
        onFound?.(result.data);
        setShown({ state: "done", result: result.data });
      } else if (!isSignedOut(result)) {
        setShown({ state: "cant" });
      }
    } catch {
      setShown({ state: "done", result: { status: "unreachable" } });
    } finally {
      setTurningOn(false);
    }
  }

  return {
    link,
    /** Google's short-lived permission for a picked file. */
    accessToken: token ?? undefined,
    shown,
    result: shown.state === "done" ? shown.result : null,
    opening,
    turningOn,
    change,
    choose,
    turnOn,
    /** Checks the link again, such as when saving found it no longer passes. */
    again: () => run(link, token),
    /** Checks a typed link once the field is left. */
    leave: () => {
      if (link.trim() && link !== checked.current) void run(link, token);
    },
    cant: () => setShown({ state: "cant" }),
  };
}

/** The "Link" field, with "Choose from Google Drive" under it for people who hold a position account. */
export function LinkField({
  id,
  placeholder,
  field,
  accounts,
  picker,
  busy,
}: {
  id: string;
  placeholder: string;
  field: Pick<
    ReturnType<typeof useLinkCheck>,
    "link" | "opening" | "change" | "choose" | "leave"
  >;
  accounts: PositionAccount[];
  picker: PickerSetup | null;
  busy: boolean;
}) {
  const { link, opening } = field;
  const canPick = picker !== null && accounts.length > 0;
  useEffect(() => {
    // So Google's picker opens at once when it's chosen.
    if (canPick) loadPicker(picker).catch(() => {});
  }, [canPick, picker]);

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
    <div>
      <Field id={id} label="Link">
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
              placeholder={placeholder}
              onChange={(e) =>
                field.change(
                  e.target.value,
                  (e.nativeEvent as InputEvent).inputType === "insertFromPaste",
                )
              }
              onBlur={field.leave}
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
              onClick={() => void field.choose(picker, accounts[0]!.account)}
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
                    onSelect={() => void field.choose(picker, a.account)}
                    className="h-auto py-1"
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{a.position}</span>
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
  );
}

export function CheckingLink() {
  return (
    <p className="flex items-center gap-2 text-fg-muted">
      <LoaderCircle
        aria-hidden
        className="size-4 animate-spin motion-reduce:animate-none"
      />
      Checking the link…
    </p>
  );
}

/** The file the check found, by its own name. */
export function FoundFile({
  kind,
  title,
  site,
}: {
  kind: FileKind;
  title: string;
  site: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <KindSquare kind={kind} />
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate", TYPE.itemTitle)}>{title}</span>
        <span className={cn("block text-fg-muted", TYPE.small)}>
          {`${KIND_WORDS[kind]} · ${site}`}
        </span>
      </span>
    </div>
  );
}

export function CheckRow({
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

const FAILURES: Record<string, [string, string]> = {
  "sign-in": [
    "It asks people to sign in.",
    "Share it so anyone with the link can view, then paste it again.",
  ],
  "not-shared": [
    "Only people given access can open it.",
    "The app can turn on link sharing for you, or you can do it in Google Drive.",
  ],
  "not-found": [
    "That page doesn't exist.",
    "Check the link, or ask whoever sent it for a new one.",
  ],
  unreachable: ["The app couldn't reach it.", "Check the link and try again."],
  "not-a-link": [
    "That isn't a link.",
    "Paste a whole address, starting with https://.",
  ],
};

/** Why the link can't be used, in the words every link check shares; nothing for a dialog's own reasons. */
export function LinkFailure({
  result,
  more = {},
}: {
  result: { status: string; accounts?: string[] };
  /** The dialog's own reasons, by status. */
  more?: Record<string, [string, string]>;
}) {
  const words: [string, string] | undefined =
    result.status === "wrong-account"
      ? // Placeholder copy, not yet worded by the designer.
        [
          "That isn't one of your position accounts.",
          `Choose the file again signed in as ${result.accounts?.join(" or ")}.`,
        ]
      : (more[result.status] ?? FAILURES[result.status]);
  return words ? (
    <CheckRow
      icon={CircleAlert}
      tone="danger"
      title={words[0]}
      detail={words[1]}
    />
  ) : null;
}
