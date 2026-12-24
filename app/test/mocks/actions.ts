"use server";

import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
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

export async function connectSending() {
  await (await mocksOrNotFound()).gmail.connect();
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
