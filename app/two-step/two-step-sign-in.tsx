"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { authLinkClass, AuthScreen } from "@/components/auth-screen";
import {
  afterEmailed,
  codeLine,
  CodeStep,
  firstMode,
  openCode,
  TIMED_OUT,
  type CodeMethods,
  type CodeState,
} from "@/components/two-step";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { FORGOT_EMAIL_KEY, localPath } from "@/lib/sign-in";
import { useQuery } from "@/lib/use-query";
import { cn } from "@/lib/utils";

type State =
  | { name: "loading" }
  | { name: "code"; methods: CodeMethods; step: CodeState }
  | {
      name: "ended";
      message: string;
      /** The code step was open, and has gone. */
      ranOut?: true;
      /** The step didn't load, so loading the page again may bring it. */
      reload?: true;
    };

export function TwoStepSignIn() {
  const query = useQuery();
  const [state, setState] = useState<State>({ name: "loading" });
  const [flash, setFlash] = useState<React.ReactNode>();

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/auth/two-step/challenge", {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
    })
      .then(async (res) => {
        if (res.status === 401) {
          setState({ name: "ended", message: TIMED_OUT });
          return;
        }
        if (!res.ok) {
          setState({
            name: "ended",
            message: "Couldn't load two-step sign-in. Try again.",
            reload: true,
          });
          return;
        }
        const methods = (await res.json()) as CodeMethods;
        setState({ name: "code", methods, step: openCode(firstMode(methods)) });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState({
            name: "ended",
            message:
              "Couldn't load two-step sign-in. Check your connection and try again.",
            reload: true,
          });
        }
      });
    return () => controller.abort();
  }, []);

  // The code step went, with the focus in it. What the page opens with is read
  // with the page.
  const ranOut = state.name === "ended" && state.ranOut;
  useEffect(() => {
    if (ranOut) document.getElementById("page-title")?.focus();
  }, [ranOut]);

  // A full load, so the proxy sees the new session cookie.
  const done = () => {
    sessionStorage.removeItem(FORGOT_EMAIL_KEY);
    window.location.replace(localPath(query?.get("next") ?? null));
  };

  return (
    <AuthScreen
      heading="Two-step sign-in"
      line={
        state.name === "code"
          ? codeLine(state.step, state.methods.to)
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
            step={state.step}
            methods={state.methods}
            onMode={(mode) =>
              setState({ ...state, step: openCode(mode, state.step.mode) })
            }
            // It comes in after the screen may have moved on.
            onEmailed={(news) =>
              setState((now) =>
                now.name === "code"
                  ? { ...now, step: afterEmailed(now.step, news) }
                  : now,
              )
            }
            onDone={done}
            onFlash={setFlash}
            onExpired={(message) => {
              setFlash(undefined);
              setState({ name: "ended", message, ranOut: true });
            }}
          />
          <p className={cn("mt-4 text-center text-fg-muted", TYPE.small)}>
            Lost your phone and your backup codes? Ask an officer to reset your
            two-step sign-in. If the officer can&apos;t, ask the system admin.
          </p>
        </>
      )}
      {state.name === "ended" && state.reload && (
        <div className="mt-4">
          <Button size="page" onClick={() => window.location.reload()}>
            Try again
          </Button>
        </div>
      )}
      {state.name === "ended" && (
        <p className={cn("mt-4 text-center", TYPE.small)}>
          <Link href="/" className={authLinkClass}>
            Back to sign in
          </Link>
        </p>
      )}
    </AuthScreen>
  );
}
