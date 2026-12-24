import { readBody } from "@/lib/messages/contract";
import { getDb } from "@/server/db";
import { chatRestored, signedRestoreCall } from "@/server/messages/restored";

// The workflow that restores a chat asks here for the chat's state, which opens
// it again. It works with Messages off for everyone, because a damaged chat may
// be why it was turned off.

export async function POST(request: Request) {
  const body = await request.text();
  const refused = await signedRestoreCall(request, "restored", body);
  if (refused) return refused;
  const read = readBody("restored", body);
  if (!read.ok) return Response.json({ reason: read.reason }, { status: 400 });
  return Response.json({
    arrived: await chatRestored(getDb(), read.value),
  });
}
