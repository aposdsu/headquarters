import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handOver } from "@/app/(app)/(shell)/settings/account/two-step/flow.ts";
import { SetUp } from "@/app/(app)/(shell)/settings/account/two-step/steps.tsx";
import { RequiredSetup } from "@/app/two-step/setup/required-setup.tsx";
import {
  afterEmailed,
  checkCode,
  codeLine,
  CodeStep,
  codesUsedUp,
  notEmailed,
  openCode,
  setupLine,
} from "@/components/two-step.tsx";
import { TOO_MANY_TODAY, tooManyResets } from "@/lib/sign-in.ts";

// What a sign-in says about an emailed code is true before, during and after
// it's sent.

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

const TO = "j•••••@example.test";
const SENDING = `Sending a code to ${TO}…`;
const FAILED = `We'll email a 6-digit code to ${TO}.`;
const SENT = `We emailed a 6-digit code to ${TO}. It works for 10 minutes.`;

describe("The code step", () => {
  const line = (step: Parameters<typeof codeLine>[0]) => codeLine(step, TO);

  it("says a code was emailed only once it was", () => {
    const chosen = openCode("email", "app");
    expect(line(chosen)).toBe(SENDING);
    expect(line(afterEmailed(chosen, "sending"))).toBe(SENDING);
    expect(line(afterEmailed(chosen, "sent"))).toBe(SENT);
  });

  it("goes back to the way in it was chosen from when none can be sent", () => {
    for (const from of ["app", "backup"] as const) {
      const step = afterEmailed(openCode("email", from), "failed");
      expect(step.mode).toBe(from);
      expect(line(step)).not.toContain("emailed");
    }
  });

  it("stays, saying it will send one, when there's no other way to go back to", () => {
    const failed = afterEmailed(openCode("email"), "failed");
    expect(failed.mode).toBe("email");
    expect(line(failed)).toBe(FAILED);
    const again = afterEmailed(failed, "sending");
    expect(line(again)).toBe(SENDING);
    expect(line(afterEmailed(again, "sent"))).toBe(SENT);
  });

  it("stays when a second code can't be sent", () => {
    const sent = afterEmailed(openCode("email", "app"), "sent");
    const again = afterEmailed(sent, "sending");
    expect(line(again)).toBe(SENDING);
    const failed = afterEmailed(again, "failed");
    expect(failed.mode).toBe("email");
    expect(line(failed)).toBe(FAILED);
  });

  it("offers to email one, not another, once one couldn't be sent", () => {
    const links = (step: Parameters<typeof codeLine>[0]) =>
      renderToStaticMarkup(
        createElement(CodeStep, {
          step,
          methods: { app: false, backup: true, email: true, to: TO },
          onMode: () => {},
          onDone: () => {},
          onFlash: () => {},
          onExpired: () => {},
        }),
      );
    // Nothing to send again until the first has gone, or couldn't.
    const first = links(openCode("email", "app"));
    expect(first).not.toContain("Send another code");
    expect(first).not.toContain("Email me a code");
    expect(first).toContain("Use a backup code");
    const failed = links(afterEmailed(openCode("email"), "failed"));
    expect(failed).toContain("Email me a code");
    expect(failed).not.toContain("Send another code");
    const sent = links(afterEmailed(openCode("email"), "sent"));
    expect(sent).toContain("Send another code");
    expect(sent).not.toContain("Email me a code");
  });

  it("says to sign in again once the step has run out, and only then", () => {
    expect(notEmailed(401)).toBe("expired");
    expect(notEmailed(404)).toBe("expired");
    expect(notEmailed(500)).toEqual({
      flash: "Couldn't send the code. Try again.",
    });
    expect(notEmailed(0)).toEqual({
      flash: "Couldn't send the code. Check your connection and try again.",
    });
    expect(notEmailed(429)).toEqual({
      flash: "Too many tries. Try again in a few minutes.",
    });
  });

  it("says what else works once the day's codes are used up", () => {
    const words = (ways: { app: boolean; backup: boolean }) =>
      renderToStaticMarkup(codesUsedUp({ ...ways, email: true }));
    const START = "You&#x27;ve reached today&#x27;s limit for codes by email. ";
    expect(words({ app: true, backup: true })).toBe(
      `${START}Use your authenticator app or a backup code.`,
    );
    expect(words({ app: true, backup: false })).toBe(
      `${START}Use your authenticator app.`,
    );
    expect(words({ app: false, backup: true })).toBe(
      `${START}Use a backup code.`,
    );
    const only = words({ app: false, backup: false });
    expect(only.replace(/<[^>]+>/g, "")).toBe(
      `${START}Set a new password to sign in today, or try again tomorrow.`,
    );
    expect(only).toMatch(
      /<a [^>]*href="\/forgot-password"[^>]*>Set a new password<\/a>/,
    );
  });

  it("leaves the way in chosen since alone", () => {
    const backup = openCode("backup", "email");
    expect(afterEmailed(backup, "failed")).toEqual(backup);
  });
});

describe("Setting up emailed codes", () => {
  it("says a code was emailed only once it was", () => {
    expect(setupLine("sending", TO)).toBe(SENDING);
    expect(setupLine("failed", TO)).toBe(FAILED);
    expect(setupLine("sent", TO)).toBe(
      `Enter the 6-digit code we emailed to ${TO}.`,
    );
  });

  it("opens before one is sent, at sign-in and from Settings", () => {
    handOver({ kind: "setup", uri: "", codes: [], app: false, to: TO });
    const screens = [
      createElement(RequiredSetup, { app: false, to: TO, uri: "", codes: [] }),
      createElement(SetUp),
    ];
    for (const screen of screens) {
      const html = renderToStaticMarkup(screen);
      // Read out when it changes to say the code was sent.
      expect(html).toMatch(new RegExp(`<p role="status"[^>]*>${SENDING}`));
      expect(html).not.toContain("we emailed");
      expect(html).not.toContain("Send a new code");
    }
  });
});

describe("Too many tries", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("says how long to wait after wrong codes, whichever kind they were", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 429 }));
    for (const path of [
      "/two-factor/verify-totp",
      "/two-factor/verify-otp",
      "/two-factor/verify-backup-code",
      "/two-step/change/verify",
    ]) {
      expect(await checkCode(path, "000000")).toEqual({
        ok: false,
        flash: "Too many wrong codes. Wait 15 minutes and try again.",
      });
    }
  });

  it("says when another reset link can be asked for", () => {
    expect(tooManyResets(TOO_MANY_TODAY)).toBe(
      "Too many tries today. Try again tomorrow, or ask an officer for help.",
    );
    expect(tooManyResets()).toBe(
      "Too many tries. Wait 15 minutes and try again.",
    );
  });
});
