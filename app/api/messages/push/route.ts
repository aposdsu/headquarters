import { callPath, readBody } from "@/lib/messages/contract";
import { checkCall } from "@/lib/messages/sign";
import { now } from "@/server/clock";
import { sendMessagePushes } from "@/server/messages/push";
import { messagesService } from "@/server/messages/service";

// The messages service calls this with the pushes for new messages. It's signed
// with the secret they share, and never opens a database connection.

export const maxDuration = 60;

export async function POST(request: Request) {
  const service = messagesService();
  const body = await request.text();
  const signed =
    service !== null &&
    (await checkCall(
      service.secrets,
      { method: "POST", path: callPath("push"), body },
      request.headers,
      now().getTime(),
    ));
  if (!signed) return new Response(null, { status: 401 });
  const read = readBody("push", body);
  if (!read.ok) return new Response(null, { status: 400 });
  return Response.json(await sendMessagePushes(read.value));
}
