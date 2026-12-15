import { notFound, redirect } from "next/navigation";
import { openNotification } from "@/server/actions/notifications";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The link in a push notification or an email (DESIGN.md › Bell and
// notifications): marks that notification read and goes to what it's about.
// Not a page anyone sees. It sits outside the shell's layout, so an unknown
// or someone else's notification answers a real 404: inside the shell the
// response has started streaming by then. The proxy sends someone who isn't
// signed in to sign in and back, and answers 404 while the feature is off.
export const instant = false;

export default async function OpenNotification({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await openNotification(getDb(), await getRequestActor(), {
    id,
  });
  if (!result.ok) {
    if (result.error === "not-signed-in") redirect("/");
    notFound();
  }
  const { href } = result.data;
  // Only an address inside HQ.
  redirect(
    href?.startsWith("/") && !href.startsWith("//") ? href : "/notifications",
  );
}
