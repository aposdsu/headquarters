"use server";

import { refresh } from "next/cache";
import type { Action, ActionResult } from "@/server/actions/define";
import {
  confirmUpload,
  discardUpload,
  requestUpload,
} from "@/server/actions/files";
import {
  cancelOrder,
  createStoreItem,
  deleteStoreItem,
  markOrdersNotPaid,
  markOrdersNotPickedUp,
  markOrdersPaid,
  markOrdersPickedUp,
  placeOrder,
  updateStoreItem,
} from "@/server/actions/store";
import { getDb } from "@/server/db";
import { transactionThenDeliver } from "@/server/jobs/outbox";
import { getRequestActor } from "@/server/request";

// The store's Server Actions: each calls its action for whoever is signed
// in (the actions hold every rule), then refreshes the page it came from.

async function run<T>(action: Action<T>, input: unknown) {
  const result = await action(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

type Refusal = Exclude<ActionResult<never>, { ok: true }>;

/** A step's refusal, thrown to undo the whole save and then returned. */
class Refused extends Error {
  readonly result: Refusal;
  constructor(result: Refusal) {
    super(result.error);
    this.result = result;
  }
}

export const startPhotoUpload = async (input: unknown) =>
  requestUpload(getDb(), await getRequestActor(), input);

/**
 * Saves the item form: confirms a new photo's upload, then creates or
 * changes the item, in one transaction, so a refused item keeps no photo.
 */
export async function saveItem(input: unknown) {
  const fields = (input ?? {}) as Record<string, unknown>;
  const db = getDb();
  const actor = await getRequestActor();
  const step = async <T>(result: Promise<ActionResult<T>>) => {
    const r = await result;
    if (!r.ok) throw new Refused(r);
    return r;
  };
  let saved: ActionResult<{ id: string }>;
  try {
    saved = await transactionThenDeliver(db, async (tx) => {
      if (typeof fields.newPhotoFileId === "string") {
        const { newPhotoFileId: fileId } = fields;
        const upload = await confirmUpload(tx, actor, { fileId });
        // One never saved is deleted after a day. It's the photo that's gone,
        // not the item.
        if (!upload.ok && upload.error === "not-found") {
          throw new Refused({
            ok: false,
            error: "invalid-input",
            fieldErrors: {
              photoFileId: ["The photo didn't upload. Choose it again."],
            },
          });
        }
        if (!upload.ok) throw new Refused(upload);
      }
      const { newPhotoFileId, itemId, ...item } = fields;
      const photo = { photoFileId: newPhotoFileId ?? item.photoFileId };
      return typeof itemId === "string"
        ? step(updateStoreItem(tx, actor, { ...item, ...photo, itemId }))
        : step(createStoreItem(tx, actor, { ...item, ...photo }));
    });
  } catch (error) {
    if (error instanceof Refused) return error.result;
    throw error;
  }
  refresh();
  return saved;
}

export const deleteItem = async (input: unknown) => run(deleteStoreItem, input);

export const order = async (input: unknown) => run(placeOrder, input);

export const cancel = async (input: unknown) => run(cancelOrder, input);

export const markPaid = async (input: unknown) => run(markOrdersPaid, input);
export const markNotPaid = async (input: unknown) =>
  run(markOrdersNotPaid, input);
export const markPickedUp = async (input: unknown) =>
  run(markOrdersPickedUp, input);
export const markNotPickedUp = async (input: unknown) =>
  run(markOrdersNotPickedUp, input);

/** Deletes a photo uploaded for an item that was never saved. */
export const discardPhotoUpload = async (input: unknown) =>
  discardUpload(getDb(), await getRequestActor(), input);
