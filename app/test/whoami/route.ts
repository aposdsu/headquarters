import { headers } from "next/headers";
import { getSignedInAccount } from "@/server/session.ts";

// Test-only: which account the browser is signed in as, for end-to-end tests
// of the sign-in helper. Not found unless the server runs with APP_TEST_PAGES=1,
// which only the end-to-end suite sets.
export async function GET() {
  const requestHeaders = await headers();
  if (process.env.APP_TEST_PAGES !== "1") {
    return new Response("Not found", { status: 404 });
  }
  const account = await getSignedInAccount(new Headers(requestHeaders));
  return Response.json({ email: account?.email ?? null });
}
