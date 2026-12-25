import { z } from "zod";
import { ADDRESS_MAX, readableUrl } from "@/lib/links/address";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { checkLinkOpens } from "@/server/links/check";
import { takeRead } from "@/server/links/previews";
import { getRequestAccess } from "@/server/request";
import { isSameOrigin } from "@/server/same-origin";
import { driveFileId } from "@/server/shared-files/drive";

// Whether a Google file someone is about to send a link to asks a stranger to
// sign in, so they can share it first. It's opened as a stranger would, and its
// name is never read: HQ can't, without access to the member's own Drive.

const Asked = z.object({ address: z.string().max(ADDRESS_MAX) });

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const access = await getRequestAccess();
  if (!access) return new Response("Not signed in", { status: 401 });
  const db = getDb();
  if (!(await isOn(db, "messages", access)))
    return new Response("Not found", { status: 404 });
  const asked = Asked.safeParse(await request.json().catch(() => null));
  if (!asked.success) return new Response("Bad request", { status: 400 });

  const answer = (isPrivate: boolean) =>
    Response.json(
      { private: isPrivate },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  const url = readableUrl(asked.data.address);
  if (!url || !driveFileId(url)) return answer(false);
  // Counted with every other link HQ reads for them.
  if (!(await takeRead(db, access.memberId))) return answer(false);
  return answer((await checkLinkOpens(url.href)) === "sign-in");
}
