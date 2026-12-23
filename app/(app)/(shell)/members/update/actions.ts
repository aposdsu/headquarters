"use server";

import { refresh } from "next/cache";
import { downloadMembers } from "@/server/actions/member-download";
import {
  previewMemberUpdate,
  updateMembers,
} from "@/server/actions/member-update";
import { getDb } from "@/server/db";
import { askAbout, type CheckedAddress } from "@/server/members/address-check";
import { getRequestActor } from "@/server/request";

// The member list's Server Actions: downloading it, checking a file of it and
// updating from that file. The actions hold every rule.

export async function downloadList(input: unknown) {
  return downloadMembers(getDb(), await getRequestActor(), input);
}

export async function check(input: unknown) {
  return previewMemberUpdate(getDb(), await getRequestActor(), input);
}

/** Comes back with the addresses to check, if any, until they're `checked`. */
export async function runUpdate(
  input: unknown,
  checked: CheckedAddress[] = [],
) {
  const result = await updateMembers(
    getDb(),
    await getRequestActor(),
    input,
    askAbout(checked),
  );
  if (result.ok) refresh();
  return result;
}
