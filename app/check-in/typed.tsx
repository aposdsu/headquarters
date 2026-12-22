"use client";

import { useState } from "react";
import { AuthScreen } from "@/components/auth-screen";
import { NeedsJavaScriptNote } from "@/components/needs-javascript-note";
import { TypedCodeForm, type TypedResult } from "@/components/typed-code-form";
import { ScanResult, type Result } from "./[code]/results";

export function TypedCode({ timeZone }: { timeZone: string }) {
  const [done, setDone] = useState<{ result: Result; eventId: string } | null>(
    null,
  );
  if (done) return <ScanResult {...done} />;

  const show = ({ id, title, place, outcome, at }: TypedResult) => {
    const time = at
      ? new Intl.DateTimeFormat("en-US", {
          hour: "numeric",
          minute: "2-digit",
          timeZone,
        }).format(new Date(at))
      : "";
    const result: Result =
      outcome === "checked-in"
        ? { kind: "checked-in", title, place, time }
        : outcome === "already"
          ? { kind: "already", time }
          : outcome === "added"
            ? { kind: "added" }
            : // An open event's code finds nothing else.
              { kind: "not-signed-up" };
    setDone({ result, eventId: id });
  };

  return (
    <AuthScreen heading="Check in">
      <NeedsJavaScriptNote>
        Checking in needs JavaScript. Turn it on in your browser to type the
        code.
      </NeedsJavaScriptNote>
      <p className="mt-4 text-center">
        Type the code from the organiser&apos;s screen.
      </p>
      <div className="mt-4">
        <TypedCodeForm onResult={show} autoFocus />
      </div>
    </AuthScreen>
  );
}
