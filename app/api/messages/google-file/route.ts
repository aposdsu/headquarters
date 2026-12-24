import { z } from "zod";
import { ADDRESS_MAX, readableUrl } from "@/lib/links/address";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { checkLinkedFile } from "@/server/links/check";
import { takeRead } from "@/server/links/previews";
import { getRequestAccess } from "@/server/request";
import { isSameOrigin } from "@/server/same-origin";
import { driveFileId } from "@/server/shared-files/drive";

// The name of a Google file someone is about to send a link to, when not
// everyone can open it and HQ can read what it's called. Only whoever asks is
// told: what's sent to the chat never has it.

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

  const answer = (name: string | null) =>
    Response.json(
      { name },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  const url = readableUrl(asked.data.address);
  if (!url || !driveFileId(url)) return answer(null);
  // Counted with every other link HQ reads for them.
  if (!(await takeRead(db, access.memberId))) return answer(null);
  const checked = await checkLinkedFile(db, url.href);
  return answer(
    checked.opens === "no" && checked.why === "sign-in"
      ? (checked.file?.title ?? null)
      : null,
  );
}
