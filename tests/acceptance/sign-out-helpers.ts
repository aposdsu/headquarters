import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { draftKey } from "../../lib/drafts.ts";
import { expect } from "../support/test";
import { click, control, isPhone, openMenu } from "./shell-helpers";

// Signing out on a shared computer must leave nothing a member typed but never
// sent. The checks read every value the browser stores, not particular key
// names, so where a draft is kept can change.

export const WAYS = ["the account menu", "the menu drawer"] as const;
export type Way = (typeof WAYS)[number];

export const signInHeading = (page: Page) =>
  page.getByRole("heading", { name: /^Sign in to / });

/** Every value the browser holds for this site, in both kinds of storage. */
export const storedInBrowser = (page: Page) =>
  page.evaluate(() =>
    [localStorage, sessionStorage]
      .flatMap((store) => Object.keys(store).map((key) => store.getItem(key)))
      .join("\n"),
  );

/** What a person can read on screen, including what's in the fields. */
const onScreen = (page: Page) =>
  page.evaluate(() => {
    const fields = Array.from(
      document.querySelectorAll<HTMLInputElement>("input, textarea"),
    )
      .filter((field) => field.checkVisibility())
      .map((field) => field.value);
    return [document.body.innerText, ...fields].join("\n");
  });

/** Signs out from a top-level page and waits for the sign-in screen. */
export async function signOut(page: Page, way: Way, memberName: string) {
  if (way === "the account menu") {
    await click(control(page, new RegExp(memberName)).first());
    await click(page.getByRole("menuitem", { name: "Sign out" }));
  } else {
    expect(isPhone(page), "only a phone has the menu drawer").toBe(true);
    const drawer = await openMenu(page);
    await click(drawer.getByRole("button", { name: "Sign out", exact: true }));
  }
  await expect(signInHeading(page)).toBeVisible();
}

export async function expectGone(page: Page, typed: string[]) {
  const stored = await storedInBrowser(page);
  for (const text of typed) {
    expect(stored, `"${text}" is still stored in the browser`).not.toContain(
      text,
    );
  }
}

/**
 * The typed text is stored nowhere, and pressing Back doesn't store it again
 * or show it: pages just left can stay in memory and save once more when
 * they're shown.
 */
export async function expectNothingLeft(page: Page, typed: string[]) {
  await expectGone(page, typed);
  await page.goBack();
  await expect(signInHeading(page)).toBeVisible();
  await expectGone(page, typed);
  await expectNotOnScreen(page, typed);
}

/**
 * The types of the browser dialogs the page raises from here on. They're
 * accepted, so an unwanted one fails an assertion instead of hanging the test.
 */
export function recordDialogs(page: Page) {
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void dialog.accept();
  });
  return asked;
}

/** Whether leaving the page now would raise the browser's "Leave site?" question. */
export const asksBeforeLeaving = (page: Page) =>
  page.evaluate(() => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  });

export async function expectNotOnScreen(page: Page, typed: string[]) {
  const shown = await onScreen(page);
  for (const text of typed) {
    expect(shown, `"${text}" is still on screen`).not.toContain(text);
  }
}

/**
 * Puts a draft of each kind in the browser, for screens that have no form that
 * makes one, and returns the text in them. The page must already be on the app.
 */
export async function plantDrafts(page: Page) {
  const typed = [
    `Private subject ${randomUUID()}`,
    `Private answer ${randomUUID()}`,
  ];
  await page.evaluate(
    (drafts) => {
      for (const [key, value] of drafts) localStorage.setItem(key!, value!);
    },
    [
      [draftKey("group-email-draft", randomUUID()), typed[0]!],
      [draftKey("task-form-draft", randomUUID(), randomUUID()), typed[1]!],
    ],
  );
  // They really are there before signing out.
  for (const text of typed) {
    expect(await storedInBrowser(page)).toContain(text);
  }
  return typed;
}
