"use server";

import {
  checkInByHand,
  checkInScreen,
  openCheckIn,
} from "@/server/actions/check-in";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

/** Saves where the organiser's screen is, which members must be near. */
export async function openScreen(input: unknown) {
  return openCheckIn(getDb(), await getRequestActor(), input);
}

/** The current code and who has checked in, asked for every few seconds. */
export async function readScreen(input: unknown) {
  return checkInScreen(getDb(), await getRequestActor(), input);
}

/** Checks the chosen members in by hand. */
export async function checkInPeople(input: unknown) {
  return checkInByHand(getDb(), await getRequestActor(), input);
}
