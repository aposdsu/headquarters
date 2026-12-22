"use server";

import { refresh } from "next/cache";
import {
  addBlogCategory,
  deleteBlogCategory,
  moveBlogCategory,
  renameBlogCategory,
} from "@/server/actions/blog";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

export async function addCategory(input: unknown) {
  const result = await addBlogCategory(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function renameCategory(input: unknown) {
  const result = await renameBlogCategory(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function moveCategory(input: unknown) {
  const result = await moveBlogCategory(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}

export async function deleteCategory(input: unknown) {
  const result = await deleteBlogCategory(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}
