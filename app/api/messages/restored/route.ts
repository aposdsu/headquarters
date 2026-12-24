import { matchCall, readBody } from "@/lib/messages/contract";
import { checkCall } from "@/lib/messages/sign";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { chatRestored } from "@/server/messages/restored";
import { messagesService } from "@/server/messages/service";

// The workflow that restores a chat asks here for the chat's state, which opens
// it again. It works with Messages off for everyone, because a damaged chat may
// be why it was turned off.

const refuse = (status: number) => new Response(null, { status });

export async function POST(request: Request) {
  const { pathname, search } = new URL(request.url);
  const service = messagesService();
  const matched = matchCall("hq", request.method, pathname);
  if (!service || matched?.call.name !== "restored") return refuse(404);
  const body = await request.text();
  const signed = await checkCall(
    service.secrets,
    { method: request.method, path: pathname + search, body },
    request.headers,
    now().getTime(),
    matched.call.key,
  );
  if (!signed) return refuse(401);
  const read = readBody("restored", body);
  if (!read.ok) return Response.json({ reason: read.reason }, { status: 400 });
  return Response.json({
    arrived: await chatRestored(getDb(), read.value),
  });
}
