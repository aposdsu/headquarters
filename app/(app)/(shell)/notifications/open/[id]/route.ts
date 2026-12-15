import { notFound, redirect } from "next/navigation";
import { openNotification } from "@/server/actions/notifications";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The link in a push notification or an email (DESIGN.md › Bell and
// notifications): marks that notification read and goes to what it's about.
// Not a page anyone sees, so it's a route: an unknown or someone else's
// notification must answer a real 404, which a page can't once it has started
// streaming. The proxy sends someone who isn't signed in to sign in and back,
// and answers 404 while the feature is off.
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const result = await openNotification(getDb(), await getRequestActor(), {
    id,
  });
  if (!result.ok) {
    if (result.error === "not-signed-in") {
      const signIn = new URL("/", request.url);
      signIn.searchParams.set("next", new URL(request.url).pathname);
      redirect(signIn.pathname + signIn.search);
    }
    notFound();
  }
  const { href } = result.data;
  // Only an address inside HQ.
  redirect(
    href?.startsWith("/") && !href.startsWith("//") ? href : "/notifications",
  );
}
