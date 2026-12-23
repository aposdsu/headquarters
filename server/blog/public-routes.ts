import { io } from "next/cache";
import { inPieces } from "../in-pieces.ts";
import { getObject, getStorage } from "../storage/client.ts";

// Answers for the blog's public files, read from storage alone: no sign-in,
// no feature switch and no database, so visits never wake it.

/** The feed or the post list; `empty` until the first rebuild has written one. */
export async function publicFile(
  key: string,
  contentType: string,
  empty: string,
): Promise<Response> {
  // Read on each visit, never while the app is built.
  await io();
  const bytes = await getObject(getStorage().bucket, key);
  return new Response(bytes ? inPieces(bytes) : empty, {
    headers: {
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400",
      // The chapter's website reads it from its visitors' browsers.
      "Access-Control-Allow-Origin": "*",
    },
  });
}
