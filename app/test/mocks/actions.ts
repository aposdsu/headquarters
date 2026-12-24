"use server";

import { addDays, addHours } from "date-fns";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import { now } from "@/server/clock";
import { isGoogleAccount } from "@/server/google/accounts";
import {
  FAILURES,
  isServiceName,
  type FailureOf,
  type ServiceName,
} from "@/server/mocks/failures";
import { loadMocks } from "@/server/mocks/load";

// What the mocks' page can do. None of it is the chapter's data: it changes what
// the made-up services answer, only where mocks are on.

const PAGE = "/test/mocks";

async function mocksOrNotFound() {
  const mocks = await loadMocks();
  if (!mocks) notFound();
  return mocks;
}

export async function setAnswer(form: FormData) {
  const mocks = await mocksOrNotFound();
  const service = String(form.get("service"));
  const answer = String(form.get("answer"));
  if (!isServiceName(service)) notFound();
  if (answer !== "" && !Object.hasOwn(FAILURES[service], answer)) notFound();
  await mocks.setFailure(
    service,
    (answer || null) as FailureOf<ServiceName> | null,
    form.get("for") === "next" ? { times: 1 } : {},
  );
  revalidatePath(PAGE);
}

/** Gives one of HQ's own accounts its access again. */
export async function putBack(form: FormData) {
  const mocks = await mocksOrNotFound();
  const account = form.get("account");
  if (!isGoogleAccount(account)) notFound();
  await mocks.ownAccounts.putBack(account);
  revalidatePath(PAGE);
}

/** The person ends HQ's access in their Google account. */
export async function endAccess(form: FormData) {
  const mocks = await mocksOrNotFound();
  const project = String(form.get("project"));
  if (project !== "internal" && project !== "members") notFound();
  await mocks.googleSignIn.endAccess(project, String(form.get("email")));
  revalidatePath(PAGE);
}

/** The person deletes an event HQ added, in their own calendar. */
export async function deleteCopy(form: FormData) {
  const mocks = await mocksOrNotFound();
  await mocks.membersCalendars.deleteCopy(String(form.get("id")));
  revalidatePath(PAGE);
}

const ANSWERS = ["accepted", "declined", "tentative", "needsAction"] as const;

/** A guest answers the chapter's invitation in their own calendar. */
export async function answerAsGuest(form: FormData) {
  const mocks = await mocksOrNotFound();
  const answer = ANSWERS.find((one) => one === form.get("answer"));
  if (!answer) notFound();
  await mocks.chapterCalendars.answerAs({
    calendarId: String(form.get("calendar")),
    eventId: String(form.get("event")),
    email: String(form.get("email")),
    answer,
  });
  revalidatePath(PAGE);
}

/** Someone deletes one of HQ's calendars in Google, or stops HQ seeing it. */
export async function changeCalendar(form: FormData) {
  const { chapterCalendars } = await mocksOrNotFound();
  const id = String(form.get("calendar"));
  const change = form.get("change");
  if (change === "delete") await chapterCalendars.deleteCalendar(id);
  else await chapterCalendars.hideCalendar(id, change === "hide");
  revalidatePath(PAGE);
}

/** The owner of a calendar that HQ only reads adds an event for tomorrow. */
export async function addToOthers(form: FormData) {
  const mocks = await mocksOrNotFound();
  const start = addDays(now(), 1);
  await mocks.chapterCalendars.addToOthers(String(form.get("calendar")), {
    title: String(form.get("title")).trim() || "Made-up event",
    start,
    end: addHours(start, 1),
  });
  revalidatePath(PAGE);
}

export async function deleteFromOthers(form: FormData) {
  const mocks = await mocksOrNotFound();
  await mocks.chapterCalendars.deleteFromOthers(
    String(form.get("calendar")),
    String(form.get("event")),
  );
  revalidatePath(PAGE);
}

const DEVICE_STATES = ["on", "off", "gone"] as const;

/** A member presses the button for push in a browser of this maker. */
export async function turnPushOn(form: FormData) {
  const mocks = await mocksOrNotFound();
  const maker = mocks.push.makers.find((one) => one === form.get("maker"));
  if (!maker) notFound();
  await mocks.push.turnOn({ email: String(form.get("email")), maker });
  revalidatePath(PAGE);
}

/** A device goes off or comes back, or its owner removes push there. */
export async function changeDevice(form: FormData) {
  const mocks = await mocksOrNotFound();
  const state = DEVICE_STATES.find((one) => one === form.get("state"));
  if (!state) notFound();
  await mocks.push.change(String(form.get("endpoint")), state);
  revalidatePath(PAGE);
}

const DRIVE_CHANGES = [
  "trash",
  "restore",
  "share",
  "unshare",
  "delete",
] as const;

/** Someone changes a file in Drive itself. */
export async function changeDriveFile(form: FormData) {
  const mocks = await mocksOrNotFound();
  const change = DRIVE_CHANGES.find((one) => one === form.get("change"));
  if (!change) notFound();
  await mocks.drive.change(String(form.get("id")), change);
  revalidatePath(PAGE);
}

export async function bounceEmail(form: FormData) {
  const mocks = await mocksOrNotFound();
  const why = String(form.get("why"));
  if (!Object.hasOwn(mocks.gmail.bounces, why)) notFound();
  await mocks.gmail.bounce(
    String(form.get("id")),
    why as keyof typeof mocks.gmail.bounces,
  );
  redirect(PAGE);
}

export async function deliverNow(form: FormData) {
  await (await mocksOrNotFound()).qstash.deliverNow(String(form.get("id")));
  revalidatePath(PAGE);
}

export async function runDaily() {
  await (await mocksOrNotFound()).qstash.runDaily();
  revalidatePath(PAGE);
}
