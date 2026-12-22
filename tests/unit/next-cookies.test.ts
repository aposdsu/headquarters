import { expect, it } from "vitest";
import { nextCookiesWhenSignedIn } from "@/server/next-cookies";

const plugin = nextCookiesWhenSignedIn();
type Context = Parameters<(typeof plugin.hooks.after)[0]["matcher"]>[0];

/** Whether cookies set by this request reach Next's cookie store. */
const passesOn = (path: string, returned: unknown) =>
  plugin.hooks.after.some((hook) =>
    hook.matcher({ path, context: { returned } } as unknown as Context),
  );

it("leaves cookies alone when nobody is signed in, so the page isn't rendered again", () => {
  expect(passesOn("/get-session", null)).toBe(false);
});

it("passes on every other change", () => {
  expect(passesOn("/get-session", { session: {}, user: {} })).toBe(true);
  expect(passesOn("/sign-out", { success: true })).toBe(true);
  expect(passesOn("/sign-in/email", null)).toBe(true);
});
