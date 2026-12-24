import { z } from "zod";
import { getDb } from "@/server/db";
import { inPieces } from "@/server/in-pieces";
import { getRequestActor } from "@/server/request";
import { sharedFilePicture } from "@/server/shared-files/picture";

// A shared file's picture for the list's rows and tiles and the preview.
// Only a file HQ lists: this is never a way to read any address.

const query = z.object({
  id: z.uuid(),
  size: z.enum(["thumbnail", "full"]).default("thumbnail"),
});

export async function GET(request: Request) {
  const actor = await getRequestActor();
  if (!actor) return new Response("Not signed in", { status: 401 });
  const params = query.safeParse(
    Object.fromEntries(new URL(request.url).searchParams),
  );
  const picture = params.success
    ? await sharedFilePicture(getDb(), actor, params.data.id, params.data.size)
    : null;
  if (!picture) return new Response("Not found", { status: 404 });
  return new Response(inPieces(picture.body), {
    headers: {
      "Content-Type": picture.contentType,
      // Shown only as an image, never as a page or a script.
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": "inline",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
