"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AuthScreen, authLinkClass } from "@/components/auth-screen";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { within15s } from "@/lib/utils";
import { SETTING_KINDS, type SettingKind } from "@/server/notifications/kinds";
import { turnEmailsBackOn, turnOffEmails } from "./actions";

type Shown =
  | { kind: "opening" }
  | { kind: "off"; about: string }
  | { kind: "back-on" }
  | { kind: "broken" }
  // HQ didn't answer (offline, or too slow): the link may still work.
  | { kind: "failed" };

const about = (kind: SettingKind) =>
  SETTING_KINDS.find((k) => k.id === kind)!.about;

export function Unsubscribe() {
  const [shown, setShown] = useState<Shown>({ kind: "opening" });
  const [undoing, setUndoing] = useState(false);
  const [undoFailed, setUndoFailed] = useState(false);

  // Read when used, not while rendering, so the page is built once at deploy.
  const token = () => location.pathname.split("/").pop() ?? "";

  const open = useCallback(async () => {
    setShown({ kind: "opening" });
    try {
      const result = await within15s(turnOffEmails(token()));
      setShown(
        result.ok
          ? { kind: "off", about: about(result.data.kind) }
          : { kind: "broken" },
      );
    } catch {
      setShown({ kind: "failed" });
    }
  }, []);

  // Once, so Undo isn't undone by development running effects twice.
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void open();
  }, [open]);

  async function undo() {
    setUndoing(true);
    setUndoFailed(false);
    try {
      const result = await within15s(turnEmailsBackOn(token()));
      setShown({ kind: result.ok ? "back-on" : "broken" });
    } catch {
      setUndoFailed(true);
    }
    setUndoing(false);
  }

  const settings = (
    <p className="mt-4 text-center">
      <Link href="/settings/notifications" className={authLinkClass}>
        Notification settings
      </Link>
    </p>
  );

  if (shown.kind === "off") {
    return (
      <AuthScreen
        heading="Emails turned off"
        line={`You won't get emails about ${shown.about} anymore. You'll still see them in HQ.`}
      >
        {undoFailed && (
          <Flash variant="danger" className="mt-4">
            Couldn&apos;t save. Try again.
          </Flash>
        )}
        <Button
          busy={undoing}
          onClick={() => void undo()}
          className="mt-4 h-10 w-full lg:h-10"
        >
          Undo
        </Button>
        {settings}
      </AuthScreen>
    );
  }
  if (shown.kind === "back-on") {
    return <AuthScreen heading="Emails turned back on">{settings}</AuthScreen>;
  }
  if (shown.kind === "broken") {
    return (
      <AuthScreen
        heading="This link doesn't work anymore"
        line="Turn emails on or off in your notification settings."
      >
        {settings}
      </AuthScreen>
    );
  }
  // Placeholder copy for waiting and failing, not yet worded by the designer.
  return (
    <AuthScreen
      heading={
        shown.kind === "failed"
          ? "Couldn't turn off these emails"
          : "Turning off emails…"
      }
    >
      <noscript>
        <Flash variant="attention" className="mt-4">
          Turning off emails from this link needs JavaScript. Turn it on in your
          browser and open the link again.
        </Flash>
      </noscript>
      {shown.kind === "failed" && (
        <>
          <Flash variant="danger" className="mt-4">
            HQ didn&apos;t answer. Check your connection and try again.
          </Flash>
          <Button
            onClick={() => void open()}
            className="mt-4 h-10 w-full lg:h-10"
          >
            Try again
          </Button>
        </>
      )}
    </AuthScreen>
  );
}
