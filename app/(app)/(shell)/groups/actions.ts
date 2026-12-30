"use server";

import { refresh } from "next/cache";
import type { Action, ActionOptions } from "@/server/actions/define";
import {
  addHolders,
  addPositionOverride,
  createGroup,
  createPosition,
  deleteGroup,
  deletePosition,
  removeEndedHolding,
  removeHolder,
  removePositionAccount,
  removePositionOverride,
  renamePosition,
  setPositionAccount,
  setPositionHolders,
  updateGroup,
} from "@/server/actions/groups";
import { disablePosition } from "@/server/actions/position-changes";
import { getDb } from "@/server/db";
import { askAbout, type CheckedAddress } from "@/server/members/address-check";
import { getRequestActor } from "@/server/request";

// Groups and positions' Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule), then refreshes the page. The ones
// that can ask to check an address say which are `checked`.

async function run<T>(
  action: Action<T>,
  input: unknown,
  options?: ActionOptions,
) {
  const result = await action(getDb(), await getRequestActor(), input, options);
  if (result.ok) refresh();
  return result;
}

export const newGroup = async (input: unknown) => run(createGroup, input);
export const saveGroup = async (input: unknown) => run(updateGroup, input);
export const removeGroup = async (input: unknown) => run(deleteGroup, input);
export const newPosition = async (input: unknown) => run(createPosition, input);
export const renameOnePosition = async (input: unknown) =>
  run(renamePosition, input);
export const removePosition = async (input: unknown) =>
  run(deletePosition, input);
export const disableOnePosition = async (input: unknown) =>
  run(disablePosition, input);
export const assignPositions = async (
  input: unknown,
  checked: CheckedAddress[] = [],
) => run(setPositionHolders, input, askAbout(checked));
export const addPositionHolders = async (
  input: unknown,
  checked: CheckedAddress[] = [],
) => run(addHolders, input, askAbout(checked));
export const removePositionHolder = async (input: unknown) =>
  run(removeHolder, input);
export const removeEndedPositionHolding = async (input: unknown) =>
  run(removeEndedHolding, input);
export const saveAccount = async (input: unknown) =>
  run(setPositionAccount, input);
export const removeAccount = async (input: unknown) =>
  run(removePositionAccount, input);
export const addOverride = async (input: unknown) =>
  run(addPositionOverride, input);
export const removeOverride = async (input: unknown) =>
  run(removePositionOverride, input);
