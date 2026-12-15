"use server";

import { refresh, updateTag } from "next/cache";
import type { Action, ActionResult } from "@/server/actions/define";
import {
  changeChapterSettings,
  setChapterLogo,
} from "@/server/actions/chapter-settings";
import { confirmUpload, requestUpload } from "@/server/actions/files";
import {
  createAccountType,
  deleteAccountType,
  editAccountType,
  moveAccountType,
} from "@/server/actions/account-types";
import {
  addMenuLink,
  editMenuLink,
  moveMenuLink,
  moveMenuPage,
  removeMenuLink,
  setMenuPageShown,
} from "@/server/actions/menu";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { deliverSoon } from "@/server/jobs/outbox";
import { loadAccess } from "@/server/permissions/check";
import { getRequestActor } from "@/server/request";

// The Settings screens' Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule), then refreshes the page, so the
// menu and the app bar change at once.

async function run<T>(action: Action<T>, input: unknown) {
  const result = await action(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

/** A step's refusal, thrown to undo the whole save and then returned. */
class Refused extends Error {
  readonly result: ActionResult<unknown>;
  constructor(result: ActionResult<unknown>) {
    super("Refused.");
    this.result = result;
  }
}

/**
 * Saves General: the name, time zone and color, then the logo when it
 * changed (`logoFileId` is a new upload, or null to remove the logo). One
 * transaction, so a refused logo leaves nothing saved, its upload included.
 */
export async function saveGeneral(input: unknown) {
  const { logoFileId, ...fields } = (input ?? {}) as Record<string, unknown>;
  const db = getDb();
  const actor = await getRequestActor();
  // changeChapterSettings isn't behind chapter-setup (setup and other
  // tickets use it), so this screen's save checks the switch itself.
  if (
    actor &&
    !(await isOn(db, "chapter-setup", await loadAccess(db, actor.memberId)))
  ) {
    return { ok: false, error: "not-found" } as const;
  }
  const step = async <T>(result: Promise<ActionResult<T>>) => {
    const r = await result;
    if (!r.ok) throw new Refused(r);
    return r;
  };
  let saved: ActionResult<unknown>;
  try {
    saved = await db.transaction(async (tx) => {
      const changed = await step(changeChapterSettings(tx, actor, fields));
      // Confirmed only now, so an upload that's never saved is swept a day later.
      if (typeof logoFileId === "string") {
        await step(confirmUpload(tx, actor, { fileId: logoFileId }));
      }
      if (logoFileId !== undefined) {
        await step(setChapterLogo(tx, actor, { fileId: logoFileId }));
      }
      return changed;
    });
  } catch (error) {
    if (error instanceof Refused) return error.result;
    throw error;
  }
  // The inner actions queued their work (a time zone change reschedules the
  // sweep) inside savepoints, so they asked for delivery before this commit.
  await deliverSoon();
  // #52's cached manifest and icons (APP_LOOK_TAG in server/app-icons.tsx).
  updateTag("app-look");
  refresh();
  return saved;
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

export const addAccountType = async (input: unknown) =>
  run(createAccountType, input);
export const changeAccountType = async (input: unknown) =>
  run(editAccountType, input);
export const moveType = async (input: unknown) => run(moveAccountType, input);
export const removeAccountType = async (input: unknown) =>
  run(deleteAccountType, input);
