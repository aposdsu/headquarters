// The sign-in, password, invitation and two-step setup forms post from scripts,
// so without JavaScript each says it needs it, in a paragraph inside <noscript>
// above the form. With JavaScript there's no such note.
import type { Browser, Locator, Page } from "@playwright/test";
import { expect } from "../support/test";

// Each form's own words go here, as the whole sentence in place of ANY.
const ANY = /JavaScript\. Turn it on in your browser/;
export const NOTES: Record<
  | "signIn"
  | "systemSignIn"
  | "forgotPassword"
  | "resetPassword"
  | "invitation"
  | "twoStepSetup",
  string | RegExp
> = {
  signIn: ANY,
  systemSignIn: ANY,
  forgotPassword: ANY,
  resetPassword: ANY,
  invitation: ANY,
  twoStepSetup: ANY,
};

/** A browser with JavaScript off, at this screen size. */
export async function withoutJavaScript(
  browser: Browser,
  baseURL: string | undefined,
  viewport: { width: number; height: number } | null,
) {
  const context = await browser.newContext({
    baseURL,
    viewport,
    javaScriptEnabled: false,
  });
  return { context, page: await context.newPage() };
}

/** Expects one note with these words, drawn above the form `button` is in. */
export async function expectNoteAboveForm(
  page: Page,
  button: Locator,
  text: string | RegExp,
) {
  await expect(button).toBeVisible();
  // Found by tag: text locators skip everything inside <noscript>.
  const note = page.locator("noscript p").filter({ visible: true });
  await expect(note, "one note").toHaveCount(1);
  await expect(note).toHaveText(text);
  const noteBox = (await note.boundingBox())!;
  const formBox = (await page
    .locator("form")
    .filter({ has: button })
    .boundingBox())!;
  expect(noteBox.y + noteBox.height, "above the form").toBeLessThanOrEqual(
    formBox.y,
  );
}

/**
 * With JavaScript on, <noscript> holds no elements, so this looks for the words
 * drawn anywhere else.
 */
export const expectNoNote = (page: Page) =>
  expect(
    page.getByText(/JavaScript\. Turn it on/).filter({ visible: true }),
  ).toHaveCount(0);
