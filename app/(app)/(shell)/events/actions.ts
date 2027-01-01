"use server";

import { refresh } from "next/cache";
import {
  acceptSpot,
  addToEventList,
  approveSuggestion,
  cancelEvent,
  cancelEventSignUp,
  createEvent,
  declineSpot,
  declineSuggestion,
  deleteEvent,
  describeEventCancel,
  describeEventDelete,
  joinWaitlist,
  leaveWaitlist,
  linkEvents,
  removeFromEventList,
  saveSignUpNote,
  signUpForEvent,
  submitAttendance,
  unlinkEvent,
  updateEvent,
  volunteerToChair,
} from "@/server/actions/events";
import {
  describeEventDraft,
  discardEventDraft,
} from "@/server/actions/event-drafts";
import { confirmUpload, requestUpload } from "@/server/actions/files";
import {
  addEventToGoogleCalendar,
  setGoogleCalendarShown,
} from "@/server/actions/google-calendar";
import {
  saveCalendarView,
  setCalendarColor,
  setCalendarHidden,
} from "@/server/actions/calendar-view";
import { getDb } from "@/server/db";
import { canEditEvent, getEvent } from "@/server/events";
import { getFreeTime } from "@/server/free-time";
import { previewLink } from "@/server/links/previews";
import { logError } from "@/server/log";
import { getRequestAccess, getRequestActor } from "@/server/request";
import type { Action } from "@/server/actions/define";
import { loadFormData } from "./form-data";

/** Runs a change made on an event's page for the signed-in member; the page's fresh data comes back with the answer. */
async function changeEvent<T>(action: Action<T>, input: unknown) {
  const result = await action(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

/** Puts the member on a full event's waiting list. */
export const joinWaitingList = async (input: unknown) =>
  changeEvent(joinWaitlist, input);

/** Takes the member off the waiting list. */
export const leaveWaitingList = async (input: unknown) =>
  changeEvent(leaveWaitlist, input);

/** Takes the spot held for the member. */
export const acceptHeldSpot = async (input: unknown) =>
  changeEvent(acceptSpot, input);

/** Turns down the spot held for the member; it goes to the next person. */
export const declineHeldSpot = async (input: unknown) =>
  changeEvent(declineSpot, input);

/** Puts a suggested event on its calendar. */
export const approveSuggested = async (input: unknown) =>
  changeEvent(approveSuggestion, input);

/** Declines a suggested event, with a reason if there is one. */
export const declineSuggested = async (input: unknown) =>
  changeEvent(declineSuggestion, input);

/** Signs chosen members up, past the limit if need be. */
export const addPeople = async (input: unknown) =>
  changeEvent(addToEventList, input);

/** Takes someone off the sign-up list; their spot goes to the next person waiting. */
export const takeOffList = async (input: unknown) =>
  changeEvent(removeFromEventList, input);

/** Shows or hides one of the member's Google calendars in HQ. */
export async function showGoogleCalendar(input: unknown) {
  return setGoogleCalendarShown(getDb(), await getRequestActor(), input);
}

/** A pasted link's preview for the description editor; null when it has none. */
export async function linkPreview(url: string) {
  const result = await previewLink(getDb(), await getRequestActor(), { url });
  return result.ok ? result.data : null;
}

/** How many of the chosen people are free in each half hour of a week, for the event form's map. */
export async function freeTime(input: unknown) {
  return getFreeTime(getDb(), await getRequestActor(), input);
}

/** Creates an event from the event form. */
export async function create(input: unknown) {
  return createEvent(getDb(), await getRequestActor(), input);
}

/**
 * Saves the event form's changes. A refusal comes with the event as it now is,
 * and who can be chosen, since what's wrong may be something the form doesn't
 * show yet.
 */
export async function update(input: {
  id: string;
  loaded?: unknown;
  choseEveryone?: boolean;
}) {
  const db = getDb();
  const result = await updateEvent(db, await getRequestActor(), {
    ...input,
    // A tab opened before the form said what it showed.
    loaded: input.loaded ?? null,
  });
  if (result.ok || result.error !== "invalid-input" || !input.loaded) {
    return { ...result, now: null };
  }
  // The refusal stands whether or not this can be read.
  try {
    const access = await getRequestAccess();
    const event = await getEvent(db, input.id);
    if (!access || !event || !canEditEvent(access, event)) {
      return { ...result, now: null };
    }
    const { initial, reminderClock, audienceChoices } = await loadFormData(
      db,
      access,
      event,
    );
    return {
      ...result,
      now: { values: initial, at: reminderClock.now, choices: audienceChoices },
    };
  } catch (error) {
    logError("Couldn't read an event after refusing its save", error);
    return { ...result, now: null };
  }
}

/** Links events into a set, or adds them to one, from the event form. */
export async function link(input: unknown) {
  return linkEvents(getDb(), await getRequestActor(), input);
}

/** Takes an event out of its linked set, from the event form. */
export async function unlink(input: unknown) {
  return unlinkEvent(getDb(), await getRequestActor(), input);
}

/** Who cancelling would tell, for the cancel confirmation. */
export async function describeCancel(input: unknown) {
  return describeEventCancel(getDb(), await getRequestActor(), input);
}

/** What deleting would take, for the delete confirmation. */
export async function describeDelete(input: unknown) {
  return describeEventDelete(getDb(), await getRequestActor(), input);
}

/** Cancels the event, or the dates of its series, and emails everyone signed up. */
export async function cancel(input: unknown) {
  const result = await cancelEvent(getDb(), await getRequestActor(), input);
  // The page comes back marked cancelled.
  if (result.ok) refresh();
  return result;
}

/** Deletes the event, or the dates of its series. */
export async function remove(input: unknown) {
  return deleteEvent(getDb(), await getRequestActor(), input);
}

/** Adds the member as a chair, and signs them up. */
export async function volunteer(input: unknown) {
  return volunteerToChair(getDb(), await getRequestActor(), input);
}

/** Puts the member on the event's sign-up list, with their note if they wrote one. */
export async function signUp(input: unknown) {
  const result = await signUpForEvent(getDb(), await getRequestActor(), input);
  // The page's sign-up list and status come back with the answer.
  if (result.ok) refresh();
  return result;
}

/** Marks the member's sign-up cancelled; they stay on the list. */
export async function cancelSignUp(input: unknown) {
  const result = await cancelEventSignUp(
    getDb(),
    await getRequestActor(),
    input,
  );
  // The page's sign-up list and status come back with the answer.
  if (result.ok) refresh();
  return result;
}

/** Changes the member's note on an event they're signed up for. */
export async function saveNote(input: unknown) {
  const result = await saveSignUpNote(getDb(), await getRequestActor(), input);
  // The page's sign-up list and status come back with the answer.
  if (result.ok) refresh();
  return result;
}

/** Sends what the member did at an event, for the closer. */
export async function sendAttendance(input: unknown) {
  const result = await submitAttendance(
    getDb(),
    await getRequestActor(),
    input,
  );
  // The page's status comes back with the answer. A refusal leaves the page
  // as it is, so the sheet keeps what was typed and says why.
  if (result.ok) refresh();
  return result;
}

/** A link to upload an image for an event's description. */
export async function startImageUpload(input: unknown) {
  return requestUpload(getDb(), await getRequestActor(), input);
}

/** Marks a description image's upload as finished. */
export async function finishImageUpload(input: unknown) {
  return confirmUpload(getDb(), await getRequestActor(), input);
}

/** Remembers the calendar view the member picked on this kind of screen. */
export async function saveView(input: unknown) {
  return saveCalendarView(getDb(), await getRequestActor(), input);
}

/** Hides or shows a chapter calendar on the member's calendar. */
export async function setHidden(input: unknown) {
  return setCalendarHidden(getDb(), await getRequestActor(), input);
}

/** Sets a calendar's color for everyone. */
export async function setColor(input: unknown) {
  return setCalendarColor(getDb(), await getRequestActor(), input);
}

/** Adds one event the member is signed up for to their Google Calendar. */
export async function addToGoogleCalendar(input: unknown) {
  return addEventToGoogleCalendar(getDb(), await getRequestActor(), input);
}

/** How many pictures and files are on a draft, for the question about discarding it. */
export async function describeDraft(input: unknown) {
  return describeEventDraft(getDb(), await getRequestActor(), input);
}

/** Throws a draft away with its pictures and files. */
export async function discardDraft(input: unknown) {
  return discardEventDraft(getDb(), await getRequestActor(), input);
}
