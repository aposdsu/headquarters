import { NextResponse, type NextRequest } from "next/server";
import { guardDesignRequest, NOINDEX } from "@/lib/design-access";

// Checks the design file's password before anything under /design is served.
export function proxy(request: NextRequest) {
  const denied = guardDesignRequest(
    request.headers.get("authorization"),
    process.env.DESIGN_PASSWORD,
  );
  if (denied) return denied;

  const response = NextResponse.next();
  response.headers.set("X-Robots-Tag", NOINDEX["X-Robots-Tag"]);
  return response;
}

export const config = {
  matcher: ["/design", "/design/:path*"],
};
