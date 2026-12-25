import { toNextJsHandler } from "better-auth/next-js";
import { getSystemAuth } from "@/server/system-auth.ts";

// The system admins' own Better Auth endpoints: sign-in with two-step
// sign-in, and sign-out. Members' are at /api/auth.
export function GET(request: Request) {
  return toNextJsHandler(getSystemAuth()).GET(request);
}

export function POST(request: Request) {
  return toNextJsHandler(getSystemAuth()).POST(request);
}
