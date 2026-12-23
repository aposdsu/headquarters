import { getDb } from "@/server/db";
import { previewImage } from "@/server/links/previews";
import { getRequestActor } from "@/server/request";

// A link preview's image or site icon, kept by HQ's server and sent on as an
// image, so a reader's browser never loads anything from the other site.
// Only a kept preview's own image: this is never a way to read any address.

export async function GET(request: Request) {
  const actor = await getRequestActor();
  if (!actor) {
    return new Response("Not signed in", { status: 401 });
  }
  const params = new URL(request.url).searchParams;
  const url = params.get("url") ?? "";
  const part = params.get("part") === "icon" ? "icon" : "image";
  const image = url
    ? await previewImage(getDb(), actor.memberId, url, part)
    : null;
  if (!image) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(image.body), {
    headers: {
      "Content-Type": image.contentType,
      // Shown only as an image, never as a page or a script.
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=86400",
    },
  });
}
