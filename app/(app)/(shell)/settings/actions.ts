"use server";

import { refresh } from "next/cache";
import type { ActionResult } from "@/server/actions/define";
import {
  changeChapterSettings,
  setChapterLogo,
} from "@/server/actions/chapter-settings";
import { confirmUpload, requestUpload } from "@/server/actions/files";
import {
  addMenuLink,
  editMenuLink,
  moveMenuLink,
  moveMenuPage,
  removeMenuLink,
  setMenuPageShown,
} from "@/server/actions/menu";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The Settings screens' Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule), then refreshes the page, so the
// menu and the app bar change at once.

type Action<T> = (
  db: ReturnType<typeof getDb>,
  actor: Awaited<ReturnType<typeof getRequestActor>>,
  input: unknown,
) => Promise<ActionResult<T>>;

async function run<T>(action: Action<T>, input: unknown) {
  const result = await action(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

/**
 * Saves General: the name, time zone and color, then the logo when it
 * changed (`logoFileId` is a new upload, or null to remove the logo).
 */
export async function saveGeneral(input: unknown) {
  const { logoFileId, ...fields } = (input ?? {}) as Record<string, unknown>;
  const db = getDb();
  const actor = await getRequestActor();
  const saved = await changeChapterSettings(db, actor, fields);
  if (!saved.ok || logoFileId === undefined) {
    if (saved.ok) refresh();
    return saved;
  }
  // Confirmed only now, so an upload that's never saved is swept a day later.
  if (typeof logoFileId === "string") {
    const confirmed = await confirmUpload(db, actor, { fileId: logoFileId });
    if (!confirmed.ok) return confirmed;
  }
  const logo = await setChapterLogo(db, actor, { fileId: logoFileId });
  refresh();
  return logo.ok ? saved : logo;
}

export const startLogoUpload = async (input: unknown) =>
  requestUpload(getDb(), await getRequestActor(), input);

export const setPageShown = async (input: unknown) =>
  run(setMenuPageShown, input);
export const movePage = async (input: unknown) => run(moveMenuPage, input);
export const addLink = async (input: unknown) => run(addMenuLink, input);
export const editLink = async (input: unknown) => run(editMenuLink, input);
export const moveLink = async (input: unknown) => run(moveMenuLink, input);
export const removeLink = async (input: unknown) => run(removeMenuLink, input);
