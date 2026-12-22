"use server";

import { refresh } from "next/cache";
import { addAdmin, removeAdmin } from "@/server/actions/admins";
import type { Action, ActionOptions } from "@/server/actions/define";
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
// (the actions hold every rule), then refreshes the page. The ones that can
// ask to check an address are told once it's `checked`.

async function run<T>(
  action: Action<T>,
  input: unknown,
  options?: ActionOptions,
) {
  const result = await action(getDb(), await getRequestActor(), input, options);
  if (result.ok) refresh();
  return result;
}

export const newRole = async (input: unknown) => run(createRole, input);
export const saveRole = async (input: unknown) => run(updateRole, input);
export const removeRole = async (input: unknown) => run(deleteRole, input);
export const newGrant = async (input: unknown, checked = false) =>
  run(grantRole, input, { askFirst: !checked });
export const dropGrant = async (input: unknown) => run(removeGrant, input);
export const makeAdmin = async (input: { memberId: string }, checked = false) =>
  run(addAdmin, input, { askFirst: !checked });
export const dropAdmin = async (input: { memberId: string }) =>
  run(removeAdmin, input);
