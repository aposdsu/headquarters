import { publicImageKey, publicImageType } from "@/server/blog/public-files";
import { inPieces } from "@/server/in-pieces";
import { getObject, getStorage } from "@/server/storage/client";

/** A public post's image. Any name HQ couldn't have made is refused before storage is asked. */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ name: string }> },
) {
  const { name } = await params;
  const contentType = publicImageType(name);
  const bytes =
    contentType && (await getObject(getStorage().bucket, publicImageKey(name)));
  if (!bytes) return new Response(null, { status: 404 });
  return new Response(inPieces(bytes), {
    headers: {
      "Content-Type": contentType,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=86400, s-maxage=86400",
    },
  });
}
