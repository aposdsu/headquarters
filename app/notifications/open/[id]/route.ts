import { redirect } from "next/navigation";
import { NOTIFICATION_GONE as GONE } from "@/server/notifications/model";
import { openNotification } from "@/server/actions/notifications";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The link in a push notification or an email (DESIGN.md › Bell and
// notifications): marks that notification read and goes to what it's about.
// Not a page anyone sees, so it's a route. The proxy sends someone who isn't
// signed in to sign in and back, and answers 404 while the feature is off.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const result = await openNotification(getDb(), await getRequestActor(), {
    id,
  });
  if (!result.ok) {
    if (result.error === "not-signed-in") redirect("/");
    // An unknown or someone else's notification: HQ's not found page, which
    // the proxy answers with a 404 (a route can't render a page itself).
    return Response.redirect(new URL(GONE, request.url));
  }
  const { href } = result.data;
  // Only an address inside HQ.
  redirect(
    href?.startsWith("/") && !href.startsWith("//") ? href : "/notifications",
  );
}
