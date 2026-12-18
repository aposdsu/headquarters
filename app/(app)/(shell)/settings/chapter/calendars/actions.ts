"use server";

import { refresh } from "next/cache";
import type { Action } from "@/server/actions/define";
import {
  createCalendar,
  deleteCalendar,
  describeCalendarAudienceChange,
  describeCalendarDelete,
  setCalendarEditors,
  updateCalendar,
} from "@/server/actions/calendars";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// Calendars' Server Actions: each calls its action for whoever is signed in
// (the actions hold every rule).

async function run<T>(action: Action<T>, input: unknown) {
  const result = await action(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export const addCalendar = async (input: unknown) => run(createCalendar, input);
export const changeCalendar = async (input: unknown) =>
  run(updateCalendar, input);
export const removeCalendar = async (input: unknown) =>
  run(deleteCalendar, input);
export const changeEditors = async (input: unknown) =>
  run(setCalendarEditors, input);
export const askAudienceChange = async (input: unknown) =>
  describeCalendarAudienceChange(getDb(), await getRequestActor(), input);
export const askDelete = async (input: unknown) =>
  describeCalendarDelete(getDb(), await getRequestActor(), input);
