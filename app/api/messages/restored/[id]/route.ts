import { getDb } from "@/server/db";
import { chatKnown, signedRestoreCall } from "@/server/messages/restored";

// The workflow that restores a chat asks here whether HQ has the chat, before it
// closes it: only HQ's state opens it again.

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const refused = await signedRestoreCall(request, "restorable", "");
  if (refused) return refused;
  const { id } = await params;
  return Response.json({ known: await chatKnown(getDb(), id) });
}
