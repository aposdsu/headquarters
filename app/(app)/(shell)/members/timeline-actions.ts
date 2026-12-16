"use server";

import { refresh } from "next/cache";
import { addTimelineNote, deleteTimelineNote } from "@/server/actions/timeline";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

export async function addNote(input: unknown) {
  const result = await addTimelineNote(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function deleteNote(input: unknown) {
  const result = await deleteTimelineNote(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}
