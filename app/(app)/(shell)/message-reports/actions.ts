"use server";

import { turnOnSending } from "@/server/actions/message-reports";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

/** Turns a member's sending back on, whether or not a report about them is kept. */
export const turnOnFor = async (input: { memberId: string }) =>
  turnOnSending(getDb(), await getRequestActor(), input);
