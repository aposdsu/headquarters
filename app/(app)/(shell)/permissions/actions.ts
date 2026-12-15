"use server";

import { refresh } from "next/cache";
import { addAdmin, removeAdmin } from "@/server/actions/admins";
import type { Action } from "@/server/actions/define";
import {
  createRole,
  deleteRole,
  grantRole,
  removeGrant,
  updateRole,
} from "@/server/actions/roles";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// Permissions' Server Actions: each calls its action for whoever is signed in
// (the actions hold every rule), then refreshes the page.

async function run<T>(action: Action<T>, input: unknown) {
  const result = await action(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export const newRole = async (input: unknown) => run(createRole, input);
export const saveRole = async (input: unknown) => run(updateRole, input);
export const removeRole = async (input: unknown) => run(deleteRole, input);
export const newGrant = async (input: unknown) => run(grantRole, input);
export const dropGrant = async (input: unknown) => run(removeGrant, input);
export const makeAdmin = async (input: { memberId: string }) =>
  run(addAdmin, input);
export const dropAdmin = async (input: { memberId: string }) =>
  run(removeAdmin, input);
