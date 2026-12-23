import { expect, it } from "vitest";
import { confirmText } from "@/app/(app)/system/settings/two-step/two-step-form.tsx";
import { wrongCodeText } from "@/components/two-step.tsx";

// Words that decide what someone does next.

it("never says a backup code was used, because HQ can't tell a used one from a mistyped one", () => {
  expect(wrongCodeText("backup")).toBe(
    "That code didn't work. Check it, or try another one: each works once.",
  );
  expect(wrongCodeText("app")).toBe(
    "That code didn't work. Try the newest code in the app.",
  );
  expect(wrongCodeText("email")).toBe(
    "That code isn't right. Check the email and try again.",
  );
});

it("says that requiring two-step sign-in signs people out now", () => {
  expect(confirmText({ who: "everyone", kind: "require", count: 71 })).toBe(
    "71 members haven't set it up. HQ signs them out now, and they set it up when they sign in again.",
  );
  expect(confirmText({ who: "admins", kind: "require", count: 1 })).toBe(
    "1 admin hasn't set it up. HQ signs them out now, and they set it up when they sign in again.",
  );
});
