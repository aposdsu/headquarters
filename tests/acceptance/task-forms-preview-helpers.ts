import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";
import { click, control } from "./shell-helpers";

// Helpers for the form editor's "Preview": the member's view of the form, opened
// over the editor in a sheet on phones and a dialog on desktop.

export const FIRST_LINE =
  "This is what members see. Nothing you enter here is saved or sent.";
export const END = "That's the end of the form. Nothing was sent.";

export const previewDialog = (page: Page) => page.getByRole("dialog");

const previewLink = (page: Page) => control(page, /^Preview$/);

/** Opens the preview from the editor's header link and waits for it. */
export async function openFormPreview(page: Page): Promise<Locator> {
  await click(previewLink(page));
  const dialog = previewDialog(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

/** A button named in words, not the header's x, which is also called "Close". */
export const footerButton = (dialog: Locator, name: string) =>
  dialog.getByRole("button", { name, exact: true }).filter({ hasText: name });

export async function closePreview(
  page: Page,
  how: "x" | "Close" | "Escape" | "backdrop" | "Back",
) {
  const dialog = previewDialog(page);
  if (how === "x") {
    await click(
      dialog
        .getByRole("button", { name: "Close", exact: true })
        .filter({ hasNotText: "Close" }),
    );
  } else if (how === "Close") {
    await click(footerButton(dialog, "Close"));
  } else if (how === "Escape") {
    await page.keyboard.press("Escape");
  } else if (how === "backdrop") {
    await page.mouse.click(5, 5);
  } else {
    await page.goBack();
  }
  // Gone without asking anything first, with the focus where it was opened.
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(previewLink(page)).toBeFocused();
}

export const top = async (target: Locator) => (await target.boundingBox())!.y;
export const left = async (target: Locator) => (await target.boundingBox())!.x;

/**
 * Every server action the page calls from now on: saving a form, sending answers
 * and uploading a file are each one, so an empty list means none of them ran.
 */
export function serverActions(page: Page): string[] {
  const calls: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.headers()["next-action"]) {
      calls.push(request.url());
    }
  });
  return calls;
}
