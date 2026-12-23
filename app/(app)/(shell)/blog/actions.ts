"use server";

import { refresh } from "next/cache";
import {
  addBlogComment,
  approveBlogPost,
  deleteBlogComment,
  deleteBlogPost,
  featureBlogPost,
  likeBlogComment,
  likeBlogPost,
  publishBlogPost,
  restoreBlogVersion,
  sendBackBlogPost,
  setBlogComments,
  submitBlogPost,
  unpublishBlogPost,
  viewBlogPost,
} from "@/server/actions/blog";
import { confirmUpload, requestUpload } from "@/server/actions/files";
import { getEditorPost, listVersions } from "@/server/blog/read";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { previewLink } from "@/server/links/previews";
import { getRequestAccess, getRequestActor } from "@/server/request";

// What the Blog's pages ask the server to do. Those that leave the member on
// the page bring it back up to date with the answer.

// ---- the editor ------------------------------------------------------------

/** The post as the server has it now, for an editor that has an older one. */
async function copy(id: string) {
  const post = await getEditorPost(getDb(), (await getRequestAccess())!, id);
  if (!post) throw new Error("The post can't be edited any more.");
  const { fields, images, savedAt } = post;
  return { fields, images, savedAt };
}

export async function publish(input: unknown) {
  const db = getDb();
  const result = await publishBlogPost(db, await getRequestActor(), input);
  if (!result.ok) return result;
  const { data } = result;
  const newer = data.state === "newer" && (await copy(data.id));
  // Members are told about a post once, however often it's published.
  return {
    ok: true as const,
    newer,
    told: data.state === "published" && data.told,
  };
}

export async function submit(input: unknown) {
  const db = getDb();
  const result = await submitBlogPost(db, await getRequestActor(), input);
  if (!result.ok) return result;
  const newer = result.data.newer && (await copy(result.data.id));
  return { ok: true as const, newer };
}

/** Links to a post's images, as it was last saved; none for one they can't edit. */
export async function savedImages(postId: string) {
  const access = await getRequestAccess();
  const db = getDb();
  if (!access || !(await isOn(db, "blog", access))) return {};
  return (await getEditorPost(db, access, postId))?.images ?? {};
}

/** A draft's saved versions, the newest first; none for a post they can't read. */
export async function versions(postId: string) {
  const access = await getRequestAccess();
  const db = getDb();
  if (!access || !(await isOn(db, "blog", access))) return [];
  return (await listVersions(db, access, postId)) ?? [];
}

/** Puts a version back, and answers with the editor's fields as they are now. */
export async function restore(input: unknown) {
  const db = getDb();
  const result = await restoreBlogVersion(db, await getRequestActor(), input);
  if (!result.ok) return null;
  const now = await copy(result.data.id);
  return result.data.newer
    ? { ...now, newer: true as const }
    : {
        ...now,
        newer: false as const,
        previousVersionId: result.data.previousVersionId,
      };
}

/** A pasted link's preview card; null when it has none. */
export async function linkPreview(url: string) {
  const result = await previewLink(getDb(), await getRequestActor(), { url });
  return result.ok ? result.data : null;
}

export async function startImageUpload(input: unknown) {
  return requestUpload(getDb(), await getRequestActor(), input);
}

export async function finishImageUpload(input: unknown) {
  return confirmUpload(getDb(), await getRequestActor(), input);
}

// ---- the post page ---------------------------------------------------------

export async function approve(input: unknown) {
  const result = await approveBlogPost(getDb(), await getRequestActor(), input);
  // One that's scheduled is its author's alone again, so the page can't stay.
  if (result.ok && result.data.state !== "scheduled") refresh();
  return result;
}

export async function sendBack(input: unknown) {
  return sendBackBlogPost(getDb(), await getRequestActor(), input);
}

export async function unpublish(input: unknown) {
  return unpublishBlogPost(getDb(), await getRequestActor(), input);
}

export async function removePost(input: unknown) {
  return deleteBlogPost(getDb(), await getRequestActor(), input);
}

export async function feature(input: unknown) {
  const result = await featureBlogPost(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function setComments(input: unknown) {
  const result = await setBlogComments(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function recordView(input: unknown) {
  return viewBlogPost(getDb(), await getRequestActor(), input);
}

export async function likePost(input: unknown) {
  return likeBlogPost(getDb(), await getRequestActor(), input);
}

export async function likeComment(input: unknown) {
  return likeBlogComment(getDb(), await getRequestActor(), input);
}

export async function comment(input: unknown) {
  const result = await addBlogComment(getDb(), await getRequestActor(), input);
  if (result.ok) refresh();
  return result;
}

export async function removeComment(input: unknown) {
  const result = await deleteBlogComment(
    getDb(),
    await getRequestActor(),
    input,
  );
  if (result.ok) refresh();
  return result;
}
