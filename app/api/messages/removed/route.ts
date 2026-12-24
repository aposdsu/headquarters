import { callPath, readBody } from "@/lib/messages/contract";
import { checkCall } from "@/lib/messages/sign";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { recordRemoved } from "@/server/messages/removed";
import { messagesService } from "@/server/messages/service";

// The messages service calls this once someone has removed another member's
// message in a chapter chat, and again until it's answered. It works with
// Messages off for everyone: the message was removed before that, and the audit
// log says so whenever HQ hears of it.

export async function POST(request: Request) {
  const service = messagesService();
  const body = await request.text();
  const signed =
    service !== null &&
    (await checkCall(
      service.secrets,
      { method: "POST", path: callPath("removed"), body },
      request.headers,
      now().getTime(),
    ));
  if (!signed) return new Response(null, { status: 401 });
  const read = readBody("removed", body);
  if (!read.ok) return new Response(null, { status: 400 });
  await recordRemoved(getDb(), read.value);
  return Response.json({ ok: true });
}
