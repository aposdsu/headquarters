"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { authLinkClass, AuthScreen } from "@/components/auth-screen";
import {
  codeLine,
  CodeStep,
  firstMode,
  OFFLINE,
  type CodeMethods,
  type CodeMode,
} from "@/components/two-step";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { localPath } from "@/lib/sign-in";
import { useQuery } from "@/lib/use-query";
import { cn } from "@/lib/utils";

// Placeholder copy, not yet worded by the designer: the step lasts 10 minutes.
const EXPIRED = "Sign in again to get a new code.";

type State =
  | { name: "loading" }
  | { name: "code"; methods: CodeMethods; mode: CodeMode }
  | { name: "ended"; message: string };

export function TwoStepSignIn() {
  const query = useQuery();
  const [state, setState] = useState<State>({ name: "loading" });
  const [flash, setFlash] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/two-step/challenge", {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
    })
      .then(async (res) => {
        if (res.status === 401) {
          setState({ name: "ended", message: EXPIRED });
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const methods = (await res.json()) as CodeMethods;
        setState({ name: "code", methods, mode: firstMode(methods) });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState({ name: "ended", message: OFFLINE });
        }
      });
    return () => controller.abort();
  }, []);

  // A full load, so the proxy sees the new session cookie.
  const done = () =>
    window.location.replace(localPath(query?.get("next") ?? null));

  return (
    <AuthScreen
      heading="Two-step sign-in"
      line={
        state.name === "code"
          ? codeLine(state.mode, state.methods.to)
          : undefined
      }
    >
      {state.name === "loading" && (
        <noscript>
          <p
            className={cn(
              "mt-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2",
              TYPE.body,
            )}
          >
            Two-step sign-in needs JavaScript. Turn it on in your browser to
            enter your code.
          </p>
        </noscript>
      )}
      {(flash ?? state.name === "ended") && (
        <Flash variant="danger" className="mt-4">
          {flash ?? (state.name === "ended" ? state.message : null)}
        </Flash>
      )}
      {state.name === "code" && (
        <>
          <CodeStep
            key={state.mode}
            mode={state.mode}
            methods={state.methods}
            onMode={(mode) => setState({ ...state, mode })}
            onDone={done}
            onFlash={setFlash}
            onExpired={(message) => {
              setFlash(undefined);
              setState({ name: "ended", message });
            }}
          />
          <p className={cn("mt-4 text-center text-fg-muted", TYPE.small)}>
            Lost your phone and your backup codes? Ask an officer to reset your
            two-step sign-in. If the officer can&apos;t, ask the system admin.
          </p>
        </>
      )}
      {state.name === "ended" && (
        <p className={cn("mt-4 text-center", TYPE.small)}>
          {/* Placeholder copy, not yet worded by the designer. */}
          <Link href="/" className={authLinkClass}>
            Back to sign in
          </Link>
        </p>
      )}
    </AuthScreen>
  );
}
