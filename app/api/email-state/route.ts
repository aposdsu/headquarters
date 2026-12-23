import { connection } from "next/server";
import { getDb } from "@/server/db";
import { emailState } from "@/server/email/state";

// What the pages that ask for a password link read when they open, and again
// once they've asked. It's the same for everyone, so it says nothing about who
// has an account. A route, since those pages are built once at deploy.

export async function GET() {
  await connection();
  return Response.json(
    { email: await emailState(getDb()) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
