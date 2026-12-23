import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { handOver } from "@/app/(app)/(shell)/settings/account/two-step/flow.ts";
import { SetUp } from "@/app/(app)/(shell)/settings/account/two-step/steps.tsx";
import { RequiredSetup } from "@/app/two-step/setup/required-setup.tsx";
import {
  afterEmailed,
  codeLine,
  nextEmailed,
  openCode,
  setupLine,
} from "@/components/two-step.tsx";

// What a sign-in says about an emailed code is true before, during and after
// it's sent.

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

const TO = "j•••••@example.test";
const SENDING = `Sending a code to ${TO}…`;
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

  it("stays, claiming nothing, when there's no other way to go back to", () => {
    const failed = afterEmailed(openCode("email"), "failed");
    expect(failed.mode).toBe("email");
    expect(line(failed)).toBeUndefined();
    const again = afterEmailed(failed, "sending");
    expect(line(again)).toBe(SENDING);
    expect(line(afterEmailed(again, "sent"))).toBe(SENT);
  });

  it("keeps the code that arrived when another can't be sent", () => {
    const sent = afterEmailed(openCode("email", "app"), "sent");
    for (const news of ["sending", "failed"] as const) {
      expect(afterEmailed(sent, news)).toEqual(sent);
    }
  });

  it("leaves the way in chosen since alone", () => {
    const backup = openCode("backup", "email");
    expect(afterEmailed(backup, "failed")).toEqual(backup);
  });
});

describe("Setting up emailed codes", () => {
  it("says a code was emailed only once it was", () => {
    expect(setupLine("sending", TO)).toBe(SENDING);
    expect(setupLine("failed", TO)).toBeUndefined();
    expect(setupLine(nextEmailed("sending", "sent"), TO)).toBe(
      `Enter the 6-digit code we emailed to ${TO}.`,
    );
    expect(nextEmailed("sent", "failed")).toBe("sent");
  });

  it("opens before one is sent, at sign-in and from Settings", () => {
    handOver({ kind: "setup", uri: "", codes: [], app: false, to: TO });
    const screens = [
      createElement(RequiredSetup, { app: false, to: TO, uri: "", codes: [] }),
      createElement(SetUp),
    ];
    for (const screen of screens) {
      const html = renderToStaticMarkup(screen);
      expect(html).toContain(SENDING);
      expect(html).not.toContain("we emailed");
    }
  });
});
