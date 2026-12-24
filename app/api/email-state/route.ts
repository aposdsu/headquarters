import { connection } from "next/server";
import { getDb } from "@/server/db";
import { recentSendingState, sendingState } from "@/server/email/state";

// What the pages that ask for a password link read when they open, and again
// once they've asked. It's the same for everyone, so it says nothing about who
// has an account. A route, since those pages are built once at deploy.

export async function GET() {
  await connection();
  const read = () => sendingState(getDb());
  // The browser tests change it from one moment to the next.
  const isTest = process.env.APP_TEST_PAGES === "1";
  return Response.json(
    { email: await (isTest ? read() : recentSendingState(read)) },
    // The same for everyone, so Vercel answers most of them itself.
    { headers: { "Cache-Control": "public, max-age=0, s-maxage=30" } },
  );
}
