import { redirect } from "next/navigation";
import { unsubscribeEmails } from "@/server/actions/notification-settings";
import { getDb } from "@/server/db";

// What the List-Unsubscribe header points to: a mail app posts here to turn
// that kind's emails off, with no page. The signed link is the only proof it
// needs. Opened in a browser, it goes to the page instead.

type Context = { params: Promise<{ token: string }> };

export async function POST(_request: Request, { params }: Context) {
  const { token } = await params;
  const result = await unsubscribeEmails(getDb(), { token });
  return new Response(null, { status: result.ok ? 200 : 404 });
}

export async function GET(_request: Request, { params }: Context) {
  const { token } = await params;
  redirect(`/unsubscribe/${encodeURIComponent(token)}`);
}
