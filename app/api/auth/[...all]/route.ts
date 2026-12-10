import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/server/auth.ts";

// Better Auth's endpoints (sign-in, sign-out, session). Sign-up refuses: HQ is invite-only.
export function GET(request: Request) {
  return toNextJsHandler(getAuth()).GET(request);
}

export function POST(request: Request) {
  return toNextJsHandler(getAuth()).POST(request);
}
