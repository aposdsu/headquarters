"use client";

import { ChevronDown, KeyRound } from "lucide-react";
import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { authLinkClass, panelClass } from "@/components/auth-screen";
import { EarlyForm } from "@/components/early-form";
import { CantSendFlash, readEmailState } from "@/components/email-state";
import { BackupCodes, CodeToCopy } from "@/components/codes";
import { QrCode } from "@/components/qr-code";
import { Button, buttonClass } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { forgetMember, forgetSystemAdmin } from "@/lib/leave";
import { pushDeviceHeader } from "@/lib/push-device";
import { MEMBER_AUTH_PATH, postAuth, TOO_MANY_TODAY } from "@/lib/sign-in";
import { cn } from "@/lib/utils";

// The two-step sign-in steps the system admin's sign-in, members' sign-in and
// Settings share: the code step, setting up an authenticator app or emailed
// codes, and saving backup codes. Every step posts to Better Auth from the
// browser, so its limits on tries apply.

export const WRONG_CODE =
  "That code didn't work. Try the newest code in the app.";
export const TOO_MANY = "Too many tries. Try again in a few minutes.";
const TOO_MANY_CODES = "Too many wrong codes. Wait 15 minutes and try again.";
export const OFFLINE = "Couldn't sign in. Check your connection and try again.";
const WRONG_EMAILED = "That code isn't right. Check the email and try again.";
// The sign-in's step lasts 10 minutes and allows 5 tries.
export const TIMED_OUT =
  "Your sign-in timed out. Sign in again, then enter your code.";
const TRIES_USED_UP =
  "Too many wrong codes. Sign in again, then enter your code.";
const EXPIRED_EMAILED = "That code has expired. Send another code.";
/** Seconds between emailed codes. */
const RESEND_SECONDS = 60;

/** The flash for an answer that isn't about the code itself, if any. */
export const failure = (status: number) =>
  status === 429 ? TOO_MANY : status === 0 || status >= 500 ? OFFLINE : null;

/** The two-step step's code field: mono, 16px, filled in by the phone's keyboard. */
export function CodeField({
  label,
  backup = false,
  value,
  onChange,
  error,
  input,
}: {
  label: string;
  backup?: boolean;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  input: CodeInput;
}) {
  return (
    <Field id="code" label={label} error={error}>
      {(props) => (
        <input
          {...props}
          ref={input}
          inputMode={backup ? "text" : "numeric"}
          autoComplete={backup ? "off" : "one-time-code"}
          autoCapitalize="off"
          spellCheck={false}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cn(
            fieldClass(error),
            "font-mono text-base leading-6 lg:text-base lg:leading-6",
          )}
        />
      )}
    </Field>
  );
}

type Checked =
  | { ok: true }
  | {
      ok: false;
      /** A flash about the whole step (offline, too many tries). */
      flash?: string;
      /** The sign-in's step ran out: sign in again. */
      expired?: boolean;
      /** The sign-in's step had too many wrong codes: sign in again. */
      triesUsedUp?: boolean;
      /** An emailed code ran out or had too many tries: send another. */
      codeExpired?: boolean;
      wrong?: boolean;
    };

/**
 * Which Better Auth the steps below post to: members' unless a page wraps
 * them in another, as the system admins' sign-in does.
 */
export const AuthPath = createContext(MEMBER_AUTH_PATH);

/** Checks a code with Better Auth. */
export async function checkCode(
  path: string,
  code: string,
  headers?: Record<string, string>,
  base: string = MEMBER_AUTH_PATH,
): Promise<Checked> {
  const answer = await postAuth(
    path,
    { code: code.replace(/\s/g, "") },
    headers,
    base,
  );
  if (answer.ok) return { ok: true };
  if (answer.status === 429) return { ok: false, flash: TOO_MANY_CODES };
  // The connection is named only when no answer came back.
  if (answer.status === 0) {
    return {
      ok: false,
      flash: "Couldn't check the code. Check your connection and try again.",
    };
  }
  if (answer.status >= 500) {
    return { ok: false, flash: "Couldn't check the code. Try again." };
  }
  if (answer.code === "INVALID_TWO_FACTOR_COOKIE") {
    return { ok: false, expired: true };
  }
  if (answer.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE") {
    return path.endsWith("-otp")
      ? { ok: false, codeExpired: true }
      : { ok: false, triesUsedUp: true };
  }
  if (answer.code === "OTP_HAS_EXPIRED")
    return { ok: false, codeExpired: true };
  return { ok: false, wrong: true };
}

/** Seconds left before another code can be sent, counting down. */
function useWait() {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left <= 0) return;
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);
  return [left, () => setLeft(RESEND_SECONDS)] as const;
}

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

const CODES_TODAY = "You've reached today's limit for codes by email.";

/** "Use your authenticator app or a backup code.", of the ones they have. */
function otherWays({ app, backup }: Pick<CodeMethods, "app" | "backup">) {
  const ways = [
    app && "your authenticator app",
    backup && "a backup code",
  ].filter(Boolean);
  return ways.length > 0 ? `Use ${ways.join(" or ")}.` : null;
}

/** While HQ can't send email. With no other way in, or none set up yet. */
export const CodeMayNotCome = (ways: Pick<CodeMethods, "app" | "backup">) => (
  <CantSendFlash>
    A code may not come.{" "}
    {otherWays(ways) ?? "Try again later, or ask an officer for help."}
  </CantSendFlash>
);

/** The day's emailed codes are used up: what else signs them in now. */
export function codesUsedUp(methods: CodeMethods) {
  return (
    <>
      {CODES_TODAY}{" "}
      {otherWays(methods) ?? (
        <>
          <Link href="/forgot-password" className={authLinkClass}>
            Set a new password
          </Link>{" "}
          to sign in today, or try again tomorrow.
        </>
      )}
    </>
  );
}

/**
 * Why a code couldn't be emailed: a flash's message, or that the step is over.
 * `usedUp` is what's said once the day's codes are used up.
 */
export function notEmailed(
  status: number,
  code?: string,
  usedUp: React.ReactNode = `${CODES_TODAY} Try again tomorrow.`,
): { flash: React.ReactNode } | "expired" {
  // Nobody is waiting for a code any more, or they may not have one emailed.
  if (status === 401 || status === 404) return "expired";
  if (status === 429 && code === TOO_MANY_TODAY) return { flash: usedUp };
  if (status === 429) return { flash: TOO_MANY };
  return {
    flash:
      status === 0
        ? "Couldn't send the code. Check your connection and try again."
        : "Couldn't send the code. Try again.",
  };
}

/** Asks Better Auth to email a code: whether it went, or why it couldn't. */
async function sendCode(
  usedUp?: React.ReactNode,
): Promise<
  Exclude<ReturnType<typeof notEmailed>, string> | "expired" | "sent" | "maybe"
> {
  const sent = await postAuth("/two-factor/send-otp", {});
  if (!sent.ok) return notEmailed(sent.status, sent.code, usedUp);
  // Asked for all the same: one that gets through is how HQ learns it can.
  return (await readEmailState()) === "stopped" ? "maybe" : "sent";
}

/** Where an emailed code is; "maybe" while HQ can't send email but tried. */
export type Emailed = "sending" | "sent" | "maybe" | "failed";

const notSentLine = (emailed: Exclude<Emailed, "sent">, to?: string) =>
  ({
    sending: `Sending a code to ${to}…`,
    maybe: `If a code comes to ${to}, it works for 10 minutes.`,
    failed: `We'll email a 6-digit code to ${to}.`,
  })[emailed];

/** The link that sends one: `another` unless the last couldn't be sent. */
const sendLink = (emailed: Emailed, another: string) =>
  emailed === "failed" ? "Email me a code" : another;

export type CodeMode = "app" | "backup" | "email";
export type CodeMethods = {
  /** An authenticator app is set up. */
  app: boolean;
  /** Some backup codes are left. */
  backup: boolean;
  /** Emailed codes are allowed. */
  email: boolean;
  /** Where emailed codes go, masked. */
  to?: string;
};

/** The way in a code step opens with. */
export const firstMode = (methods: CodeMethods): CodeMode =>
  methods.app ? "app" : methods.email ? "email" : "backup";

/** The code step: the way in that's open, and what became of an emailed code. */
export type CodeState = {
  mode: CodeMode;
  /** The way in it was chosen from, to go back to until a code is sent. */
  from?: CodeMode;
  emailed: Emailed;
};

export const openCode = (mode: CodeMode, from?: CodeMode): CodeState => ({
  mode,
  from,
  emailed: "sending",
});

/** The step once an emailed code's news is in. */
export function afterEmailed(now: CodeState, news: Emailed): CodeState {
  // They've chosen another way in since.
  if (now.mode !== "email") return now;
  if (news === "failed" && now.from) return openCode(now.from);
  return {
    mode: now.mode,
    from: news === "sent" || news === "maybe" ? undefined : now.from,
    emailed: news,
  };
}

/**
 * What a code that didn't work is told. HQ can't tell a used backup code from
 * a mistyped one, so it never says a code was used: someone locked out would
 * cross off a good one.
 */
export const wrongCodeText = (mode: CodeMode) =>
  ({
    app: WRONG_CODE,
    backup:
      "That code didn't work. Check it, or try another one: each works once.",
    email: WRONG_EMAILED,
  })[mode];

/** The line under the code step's heading. */
export function codeLine({ mode, emailed }: CodeState, to?: string) {
  if (mode === "email") {
    return emailed === "sent"
      ? `We emailed a 6-digit code to ${to}. It works for 10 minutes.`
      : notSentLine(emailed, to);
  }
  return mode === "backup"
    ? "Enter one of your backup codes."
    : "Enter the 6-digit code from your authenticator app.";
}

/** The line over the code field when setting up emailed codes. */
export const setupLine = (emailed: Emailed, to: string) =>
  emailed === "sent"
    ? `Enter the 6-digit code we emailed to ${to}.`
    : notSentLine(emailed, to);

type CodeInput = React.RefObject<HTMLInputElement | null>;

/**
 * Moves focus to the code field when the button that had it has gone, or is
 * `leaving`. Someone who has moved on to something else stays there.
 */
function focusCode(input: CodeInput, leaving?: Element) {
  const at = document.activeElement;
  if (!at || at === document.body || at === leaving) input.current?.focus();
}

type CodeStepProps = {
  step: CodeState;
  methods: CodeMethods;
  onMode: (mode: CodeMode) => void;
  onDone: () => void;
  onFlash: (message: React.ReactNode) => void;
  onExpired: (message: string) => void;
  /** News of an emailed code, where they're allowed. */
  onEmailed?: (news: Emailed) => void;
};

/**
 * The code step of a sign-in: the authenticator app's code, a backup code or
 * an emailed one. Each way in starts afresh, with focus on its code field once
 * another was open.
 */
export function CodeStep(props: CodeStepProps) {
  const { mode } = props.step;
  const input = useRef<HTMLInputElement>(null);
  const open = useRef(mode);
  useEffect(() => {
    if (open.current === mode) return;
    open.current = mode;
    focusCode(input);
  }, [mode]);
  // The step allows 5 wrong codes in all, whichever way in they were typed.
  const [wrongCodes, setWrongCodes] = useState(0);
  return (
    <WayIn
      key={mode}
      {...props}
      input={input}
      wrongCodes={wrongCodes}
      setWrongCodes={setWrongCodes}
    />
  );
}

/** One way in. Emailed codes go out when that way is chosen. */
function WayIn({
  step: { mode, emailed },
  methods,
  onMode,
  onDone,
  onFlash,
  onExpired,
  onEmailed,
  input,
  wrongCodes,
  setWrongCodes,
}: CodeStepProps & {
  input: CodeInput;
  wrongCodes: number;
  setWrongCodes: (count: number) => void;
}) {
  const base = useContext(AuthPath);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [wait, startWait] = useWait();
  /** The first code was sent, or couldn't be: until then there's no other to ask for. */
  const [tried, setTried] = useState(false);
  const backup = mode === "backup";
  const sending = useRef(false);

  /** `from` is the button pressed, which the wait takes the place of. */
  async function emailCode(from?: Element) {
    if (sending.current) return;
    sending.current = true;
    onFlash(undefined);
    onEmailed?.("sending");
    const answer = await sendCode(codesUsedUp(methods));
    sending.current = false;
    setTried(true);
    if (answer === "expired") return onExpired(TIMED_OUT);
    if (typeof answer === "object") {
      onFlash(answer.flash);
      return onEmailed?.("failed");
    }
    onEmailed?.(answer);
    startWait();
    if (from) focusCode(input, from);
  }

  // Choosing emailed codes sends one.
  useEffect(() => {
    if (mode === "email") void emailCode();
    // Only when the step changes to email.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    const result = await checkCode(
      {
        app: "/two-factor/verify-totp",
        backup: "/two-factor/verify-backup-code",
        email: "/two-factor/verify-otp",
      }[mode],
      code,
      undefined,
      base,
    );
    if (result.ok) {
      onDone();
      return;
    }
    setBusy(false);
    if (result.expired || result.triesUsedUp) {
      onExpired(result.expired ? TIMED_OUT : TRIES_USED_UP);
      return;
    }
    onFlash(result.flash);
    if (result.codeExpired) setError(EXPIRED_EMAILED);
    if (result.wrong) {
      setWrongCodes(wrongCodes + 1);
      if (mode !== "email" && wrongCodes + 1 >= 5) {
        onExpired(TRIES_USED_UP);
        return;
      }
      setError(wrongCodeText(mode));
      setCode("");
    }
    input.current?.focus();
  }

  const links: { label: string; to: CodeMode }[] = [];
  if (mode !== "app" && methods.app) {
    links.push({ label: "Use your authenticator app", to: "app" });
  }
  if (mode !== "backup")
    links.push({ label: "Use a backup code", to: "backup" });
  if (mode !== "email" && methods.email) {
    links.push({ label: "Email me a code", to: "email" });
  }

  return (
    <>
      {mode === "email" && emailed === "maybe" && (
        <CodeMayNotCome {...methods} />
      )}
      <EarlyForm onSubmit={verify} noValidate className={panelClass}>
        <CodeField
          label={backup ? "Backup code" : "Code"}
          backup={backup}
          value={code}
          onChange={setCode}
          error={error}
          input={input}
        />
        <Button type="submit" variant="primary" busy={busy} size="page">
          Verify
        </Button>
      </EarlyForm>
      <div className={cn("mt-4 flex flex-col items-center gap-2", TYPE.small)}>
        {mode === "email" &&
          (tried || emailed !== "sending") &&
          (wait > 0 ? (
            <p className="text-fg-muted">Send another code in {clock(wait)}</p>
          ) : (
            <button
              type="button"
              onClick={(event) => emailCode(event.currentTarget)}
              className={authLinkClass}
            >
              {sendLink(emailed, "Send another code")}
            </button>
          ))}
        {links.map((link) => (
          <button
            key={link.to}
            type="button"
            onClick={() => onMode(link.to)}
            className={authLinkClass}
          >
            {link.label}
          </button>
        ))}
      </div>
    </>
  );
}

/**
 * Step 1 of setting up an authenticator app. Phones and tablets lead with
 * the link that opens the app on this device, which can't scan its own
 * screen; desktop shows the QR code first.
 */
export function AuthenticatorKey({
  uri,
  inApp = false,
}: {
  uri: string;
  /** In Settings, with the app around it, rather than at sign-in. */
  inApp?: boolean;
}) {
  const [showQr, setShowQr] = useState(false);
  const key = new URL(uri).searchParams.get("secret") ?? "";
  return (
    <>
      <p className="lg:hidden">
        <strong>1.</strong> Add your account to your authenticator app, such as
        Google Authenticator.
      </p>
      <p className="hidden lg:block">
        <strong>1.</strong> Scan this code with an authenticator app, such as
        Google Authenticator.
      </p>
      <a
        href={uri}
        className={buttonClass(
          "default",
          inApp ? "control" : "page",
          "w-full lg:hidden",
        )}
      >
        <KeyRound aria-hidden />
        Add to authenticator app
      </a>
      <QrCode value={uri} className="mx-auto hidden lg:block" />
      <div className="flex flex-col gap-2">
        <p className={cn("text-fg-muted", TYPE.small)}>
          <span className="lg:hidden">Or enter this key in the app:</span>
          <span className="hidden lg:inline">
            Can&apos;t scan it? Enter this key in the app:
          </span>
        </p>
        <CodeToCopy code={key} label="Copy key" />
      </div>
      <div className="lg:hidden">
        <button
          type="button"
          aria-expanded={showQr}
          onClick={() => setShowQr(!showQr)}
          className={cn(authLinkClass, "flex items-center gap-1 text-left")}
        >
          Setting up on another device? Show QR code
          <ChevronDown
            aria-hidden
            className={cn("size-4 shrink-0", showQr && "rotate-180")}
          />
        </button>
        {showQr && <QrCode value={uri} className="mx-auto mt-4" />}
      </div>
    </>
  );
}

/**
 * Checks the first code of a new authenticator app or emailed codes: the
 * field's state and the submit handler, for a form that lays them out.
 */
export function useSetupCode(
  path: string,
  onVerified: () => void,
  onFlash: (message: string | undefined) => void,
) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const emailed = path.endsWith("-otp");
  const base = useContext(AuthPath);

  async function verify(event?: React.FormEvent) {
    event?.preventDefault();
    if (busy) return;
    setBusy(true);
    // Finishing setup signs the other devices out. This one keeps push.
    const result = await checkCode(path, code, await pushDeviceHeader(), base);
    if (result.ok) {
      onVerified();
      return;
    }
    setBusy(false);
    onFlash(result.flash);
    if (!result.flash) {
      setError(
        result.codeExpired
          ? EXPIRED_EMAILED
          : emailed
            ? WRONG_EMAILED
            : WRONG_CODE,
      );
      setCode("");
    }
    input.current?.focus();
  }

  const field = (
    <CodeField
      label="Code"
      value={code}
      onChange={setCode}
      error={error}
      input={input}
    />
  );
  return { field, input, busy, verify };
}

/** Setting up an authenticator app in the sign-in layout's panel. */
export function AuthenticatorSetup({
  uri,
  onVerified,
  onFlash,
}: {
  uri: string;
  onVerified: () => void;
  onFlash: (message: string | undefined) => void;
}) {
  const { field, busy, verify } = useSetupCode(
    "/two-factor/verify-totp",
    onVerified,
    onFlash,
  );
  return (
    <EarlyForm onSubmit={verify} noValidate className={panelClass}>
      <AuthenticatorKey uri={uri} />
      <hr className="border-border-default" />
      <p>
        <strong>2.</strong> Enter the 6-digit code the app shows.
      </p>
      {field}
      <Button type="submit" variant="primary" busy={busy} size="page">
        Verify
      </Button>
    </EarlyForm>
  );
}

/** "Send a new code", waiting a minute between codes, for emailed setup. */
export function useEmailedCode(
  emailed: Emailed,
  onFlash: (message: React.ReactNode) => void,
  onEmailed: (news: Emailed) => void,
  input: CodeInput,
) {
  const [wait, startWait] = useWait();
  const [tried, setTried] = useState(false);
  const sending = useRef(false);
  /** `from` is the button pressed, which the wait takes the place of. */
  async function send(from?: Element) {
    if (sending.current) return;
    sending.current = true;
    onFlash(undefined);
    onEmailed("sending");
    const answer = await sendCode();
    sending.current = false;
    setTried(true);
    if (answer === "expired" || typeof answer === "object") {
      // Setting up is for someone signed in, so there's no step to run out.
      onFlash(
        answer === "expired"
          ? "Couldn't send the code. Try again."
          : answer.flash,
      );
      return onEmailed("failed");
    }
    onEmailed(answer);
    startWait();
    if (from) focusCode(input, from);
  }
  // Until the first was sent, or couldn't be, there's no other to ask for.
  const link =
    !tried && emailed === "sending" ? null : wait > 0 ? (
      <span className="text-fg-muted">Send a new code in {clock(wait)}</span>
    ) : (
      <button
        type="button"
        onClick={(event) => send(event.currentTarget)}
        className={authLinkClass}
      >
        {sendLink(emailed, "Send a new code")}
      </button>
    );
  return { send, link };
}

/**
 * Setting up emailed codes, when they're the only kind allowed: nothing to
 * scan, so a code is emailed and checked.
 */
export function EmailedSetup({
  emailed,
  onVerified,
  onFlash,
  onEmailed,
}: {
  emailed: Emailed;
  onVerified: () => void;
  onFlash: (message: React.ReactNode) => void;
  onEmailed: (news: Emailed) => void;
}) {
  const { field, input, busy, verify } = useSetupCode(
    "/two-factor/verify-otp",
    onVerified,
    onFlash,
  );
  const { send, link } = useEmailedCode(emailed, onFlash, onEmailed, input);
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    void send();
  }, [send]);
  return (
    <>
      {emailed === "maybe" && <CodeMayNotCome app={false} backup={false} />}
      <EarlyForm onSubmit={verify} noValidate className={panelClass}>
        {field}
        <Button type="submit" variant="primary" busy={busy} size="page">
          Verify
        </Button>
      </EarlyForm>
      <p className={cn("mt-4 text-center", TYPE.small)}>{link}</p>
    </>
  );
}

/** Saving backup codes, with the button that goes on once they're saved. */
export function BackupCodesStep({
  codes,
  button,
  onDone,
  className,
  inApp = false,
}: {
  codes: string[];
  /** "Continue" after setup, "Done" after making new codes. */
  button: string;
  onDone: () => void;
  className?: string;
  /** In Settings, with the app around it, rather than at sign-in. */
  inApp?: boolean;
}) {
  const [saved, setSaved] = useState(false);
  return (
    <div className={className ?? panelClass}>
      <p>
        If you lose your phone, each code signs you in once. Keep them somewhere
        safe, like a password manager.
      </p>
      <BackupCodes codes={codes} />
      <CheckboxRow checked={saved} onCheckedChange={setSaved}>
        I&apos;ve saved my backup codes
      </CheckboxRow>
      <Button
        variant="primary"
        disabled={!saved}
        onClick={onDone}
        size={inApp ? "control" : "page"}
        className="w-full"
      >
        {button}
      </Button>
    </div>
  );
}

/** "Sign out", under setup. */
export function SignOutLink({
  onFlash,
  onSignedOut,
}: {
  onFlash: (message: string) => void;
  onSignedOut: () => void;
}) {
  const base = useContext(AuthPath);
  async function signOut() {
    const member = base === MEMBER_AUTH_PATH;
    // Push and what was typed are a member's: a system admin signing out
    // leaves a member signed in on this browser as they were.
    const ended = await postAuth(
      "/sign-out",
      {},
      member ? await pushDeviceHeader() : {},
      base,
    );
    if (!ended.ok) {
      return onFlash(
        ended.status === 0
          ? "Couldn't sign out. Check your connection and try again."
          : "Couldn't sign out. Try again.",
      );
    }
    if (member) await forgetMember();
    else forgetSystemAdmin();
    onSignedOut();
  }
  return (
    <p className={cn("mt-4 text-center", TYPE.small)}>
      <button type="button" onClick={signOut} className={authLinkClass}>
        Sign out
      </button>
    </p>
  );
}
