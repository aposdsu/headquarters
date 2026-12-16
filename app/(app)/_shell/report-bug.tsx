"use client";

import {
  createContext,
  use,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { recordingUrl } from "../posthog-loader";
import { loadBugReport, sendBugReport } from "./report-bug-actions";

// "Report a bug": a dialog over whichever page the member is on. It opens from
// the menu, and its draft stays put until it's sent or thrown away.

const MAX = 2000;
const FAILED =
  "Your report didn't go through. Your text is still here. Try again in a few minutes.";

type Status = Awaited<ReturnType<typeof loadBugReport>>;

const ReportBug = createContext<() => void>(() => {});

const never = () => () => {};

/**
 * Opens the "Report a bug" dialog. Null until the page's script runs, so the
 * menu never shows a button that would do nothing.
 */
export function useReportBug() {
  const open = use(ReportBug);
  const ready = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  return ready ? open : null;
}

function subscribeOnline(onChange: () => void) {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

export function ReportBugProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [text, setText] = useState("");
  // Kept across retries of the same words, so a resent report is filed once.
  const [key, setKey] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const online = useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine,
    () => true,
  );

  const show = () => {
    // The last report's toast would cover the dialog's words on a phone.
    toast.dismiss("report-sent");
    setOpen(true);
    setDiscarding(false);
    setError(undefined);
    setFailed(undefined);
    // Offline, the last answer stands and Send stays disabled.
    loadBugReport().then(setStatus, () => {});
  };
  const clear = () => {
    setText("");
    setKey(null);
    setOpen(false);
  };
  const onOpenChange = (next: boolean) => {
    if (next || sending) return;
    if (text.trim() && !status?.limitReached) setDiscarding(true);
    else setOpen(false);
  };

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (sending) return;
    setFailed(undefined);
    if (!text.trim()) {
      return setError("Describe what went wrong before sending.");
    }
    if (text.trim().length > MAX) {
      return setError("Shorten it to 2,000 characters.");
    }
    setSending(true);
    const sendKey = key ?? crypto.randomUUID();
    setKey(sendKey);
    try {
      const result = await sendBugReport({
        key: sendKey,
        description: text,
        path: window.location.pathname,
        recordingUrl: await recordingUrl().catch(() => undefined),
      });
      if (result.ok) {
        clear();
        toast.success("Report sent. Thanks.", {
          // One at a time: stacked toasts would cover each other's "View it".
          id: "report-sent",
          action: {
            label: "View it",
            onClick: () => window.open(result.data.url, "_blank", "noopener"),
          },
        });
      } else {
        const errors = result.error === "invalid-input" && result.fieldErrors;
        if (errors && errors.description) setError(errors.description[0]);
        else setFailed((errors && errors[""]?.[0]) || FAILED);
      }
    } catch {
      setFailed(FAILED);
    } finally {
      setSending(false);
    }
  };

  const over = text.length > MAX;
  return (
    <ReportBug value={show}>
      {children}
      <Dialog open={open} onOpenChange={onOpenChange}>
        {discarding ? (
          <DialogContent
            title="Discard changes?"
            description="Your changes to this won't be saved."
            hideX
            footer={
              <>
                <Button onClick={() => setDiscarding(false)}>
                  Keep editing
                </Button>
                <Button variant="danger" onClick={clear}>
                  Discard
                </Button>
              </>
            }
          />
        ) : status?.limitReached ? (
          <DialogContent
            title="Report a bug"
            hideX
            footer={<Button onClick={() => setOpen(false)}>Close</Button>}
          >
            <p>You&apos;ve sent 5 reports today. You can send more tomorrow.</p>
          </DialogContent>
        ) : (
          <DialogContent
            title="Report a bug"
            footer={
              <>
                <Button disabled={sending} onClick={clear}>
                  Cancel
                </Button>
                {!online && (
                  <p
                    className={cn(
                      "order-last self-center text-center text-fg-muted md:order-none",
                      TYPE.small,
                    )}
                  >
                    You&apos;re offline.
                  </p>
                )}
                <Button
                  type="submit"
                  form="report-bug"
                  variant="primary"
                  busy={sending}
                  disabled={!online}
                >
                  {sending ? "Sending…" : "Send report"}
                </Button>
              </>
            }
          >
            <form
              id="report-bug"
              noValidate
              onSubmit={send}
              className="flex flex-col gap-4"
            >
              <Flash variant="attention">
                <strong>Reports are public.</strong> Anyone can read them on
                GitHub. Leave out names, phone numbers and anything private.
              </Flash>
              {failed && <Flash variant="danger">{failed}</Flash>}
              <Field
                id="bug-description"
                label="What went wrong?"
                hint="What you did, what you expected, and what happened instead."
                error={error}
                below={
                  text.length >= 1800 && (
                    <span
                      className={cn(
                        "block text-right tabular-nums",
                        over && "text-danger-fg",
                      )}
                    >
                      {text.length.toLocaleString("en-US")} of 2,000
                    </span>
                  )
                }
              >
                {(props) => (
                  <textarea
                    {...props}
                    rows={5}
                    value={text}
                    readOnly={sending}
                    onChange={(e) => {
                      setText(e.target.value);
                      setKey(null);
                      setError(undefined);
                    }}
                    // A field's set heights would leave it one line tall.
                    className={cn(
                      fieldClass(error),
                      "h-auto py-1.5 md:h-auto lg:h-auto",
                    )}
                  />
                )}
              </Field>
              {status && (
                <p className={cn("text-fg-muted", TYPE.small)}>
                  {status.recording
                    ? `HQ adds this page's address, your device (${status.device}) and a link to a recording of this visit. It doesn't add your name or email.`
                    : `HQ adds this page's address and your device (${status.device}). It doesn't add your name or email.`}
                </p>
              )}
            </form>
          </DialogContent>
        )}
      </Dialog>
    </ReportBug>
  );
}
