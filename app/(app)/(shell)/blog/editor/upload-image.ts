import { couldnt, within15s } from "@/lib/utils";
import { finishImageUpload, startImageUpload } from "../actions";

/** Stores an image for the post, ready for its fields to use. */
export async function uploadBlogImage(
  postId: string,
  blob: Blob,
  contentType: string,
): Promise<{ ok: true; fileId: string } | { ok: false; reason: string }> {
  try {
    const link = await within15s(
      startImageUpload({
        kind: "blog-image",
        contentType,
        size: blob.size,
        belongsToType: "blog-post",
        belongsToId: postId,
      }),
      { read: true },
    );
    if (!link.ok) {
      const tooBig = link.error === "invalid-input" && link.fieldErrors.size;
      return {
        ok: false,
        reason: tooBig ? tooBig[0]! : couldnt("add the image", null),
      };
    }
    const put = await fetch(link.data.url, {
      method: "PUT",
      body: blob,
      headers: { "Content-Type": contentType },
      signal: AbortSignal.timeout(15_000),
    });
    const { fileId } = link.data;
    if (
      put.ok &&
      (await within15s(finishImageUpload({ fileId }), { read: true })).ok
    ) {
      return { ok: true, fileId };
    }
  } catch (error) {
    return { ok: false, reason: couldnt("add the image", error) };
  }
  return { ok: false, reason: couldnt("add the image", null) };
}
