"use server";

import { refresh } from "next/cache";
import type { Action } from "@/server/actions/define";
import { sortOwnProgress } from "@/server/actions/progress";
import { confirmUpload } from "@/server/actions/files";
import {
  approveSubmission,
  countAudience,
  createTask,
  deleteTask,
  describeAudienceChange,
  describeFormChange,
  discardTaskUpload,
  downloadSubmissions as downloadSubmissionsAction,
  downloadWhosDone as downloadWhosDoneAction,
  markTaskDone,
  markTaskNotDone,
  reopenSubmission,
  saveForm,
  sendBackSubmission,
  startTaskUpload,
  submitForm,
  updateTask,
} from "@/server/actions/tasks";
import {
  completeTransition,
  markTransitionStep,
  tickOffTransition,
} from "@/server/actions/transitions";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// Tasks' Server Actions: each calls its action for whoever is signed in (the
// actions hold every rule). Ticking and sorting stay on the page they came
// from, so they refresh it; the form moves to another page, which loads
// fresh.

export async function tick(input: unknown) {
  const result = await markTaskDone(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function untick(input: unknown) {
  const result = await markTaskNotDone(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function create(input: unknown) {
  return createTask(getDb(), await getRequestActor(), input);
}

export async function update(input: unknown) {
  return updateTask(getDb(), await getRequestActor(), input);
}

export async function remove(input: unknown) {
  return deleteTask(getDb(), await getRequestActor(), input);
}

export async function count(input: unknown) {
  return countAudience(getDb(), await getRequestActor(), input);
}

export async function sortProgress(input: unknown) {
  const result = await sortOwnProgress(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function saveTaskForm(input: unknown) {
  return saveForm(getDb(), await getRequestActor(), input);
}

/** What saving a changed form would remove. */
export async function describeForm(input: unknown) {
  return describeFormChange(getDb(), await getRequestActor(), input);
}

export async function sendAnswers(input: unknown) {
  return submitForm(getDb(), await getRequestActor(), input);
}

/** A link to upload a file for one of a form's questions. */
export async function startUpload(input: unknown) {
  return startTaskUpload(getDb(), await getRequestActor(), input);
}

/** Marks a file's upload as finished. */
export async function finishUpload(fileId: string) {
  return confirmUpload(getDb(), await getRequestActor(), { fileId });
}

/** Deletes an upload that never joined the answers sent. */
export async function discardUpload(fileId: string) {
  return discardTaskUpload(getDb(), await getRequestActor(), { fileId });
}

export async function describeChange(input: unknown) {
  return describeAudienceChange(getDb(), await getRequestActor(), input);
}

export async function markStep(input: unknown) {
  const result = await markTransitionStep(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function tickOff(input: unknown) {
  const result = await tickOffTransition(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function completeForThem(input: unknown) {
  const result = await completeTransition(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

/**
 * A refusal because the answers changed refreshes too, so the reviewer sees
 * what's there now.
 */
async function decision<T>(action: Action<T>, input: unknown) {
  const result = await action(getDb(), await getRequestActor(), input);
  if (result.ok || result.error === "closed") refresh();
  return result;
}

export async function approveAnswers(input: unknown) {
  return decision(approveSubmission, input);
}

export async function sendBackAnswers(input: unknown) {
  return decision(sendBackSubmission, input);
}

export async function reopenAnswers(input: unknown) {
  return decision(reopenSubmission, input);
}

export async function downloadSubmissions(input: unknown) {
  return downloadSubmissionsAction(getDb(), await getRequestActor(), input);
}

/** The file to save; nothing on the page changes, so nothing refreshes. */
export async function downloadWhosDone(input: unknown) {
  return downloadWhosDoneAction(getDb(), await getRequestActor(), input);
}
