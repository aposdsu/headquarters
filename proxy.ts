import { NextResponse, type NextRequest } from "next/server";
import { guardDesignRequest, NOINDEX } from "@/lib/design-access";
import { featureGate } from "@/server/features/gate";

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Checks the design file's password before anything under /design is served.
  if (pathname === "/design" || pathname.startsWith("/design/")) {
    const denied = guardDesignRequest(
      request.headers.get("authorization"),
      process.env.DESIGN_PASSWORD,
    );
    if (denied) return denied;
    const response = NextResponse.next();
    response.headers.set("X-Robots-Tag", NOINDEX["X-Robots-Tag"]);
    return response;
  }

  // Test-only pages and switched-off features answer 404 before they render.
  if ((await featureGate(pathname, request.headers)) === "not-found") {
    // Next's own not-found route: it renders app's not-found page with a 404.
    // It isn't a documented rewrite target, but the switches-off e2e spec
    // checks the 404, so a Next upgrade that changes it fails CI.
    return NextResponse.rewrite(new URL("/_not-found", request.url));
  }
  return NextResponse.next();
}

export const config = {
  // Every feature's paths (server/features/list.ts) belong here too.
  matcher: ["/design", "/design/:path*", "/test/:path*"],
};
