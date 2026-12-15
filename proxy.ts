import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { PATH_HEADER } from "@/app/(app)/_shell/path-header";
import { isSignedInPath } from "@/server/menu";
import { guardDesignRequest, NOINDEX } from "@/lib/design-access";
import { contentSecurityPolicy } from "@/server/csp";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";
import { featureGate } from "@/server/features/gate";
import { NOTIFICATION_GONE } from "@/server/notifications/model";
import { systemAdminVisit } from "@/server/system-admin";

export async function proxy(request: NextRequest) {
  const response = await route(request);
  response.headers.set("Content-Security-Policy", contentSecurityPolicy());
  return response;
}

async function route(request: NextRequest): Promise<Response> {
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

  // Signed-in pages send a visitor with no session cookie to sign in (`/`),
  // remembering the page. Only the cookie is checked here, never the
  // database; the page itself checks the session.
  if (isSignedInPath(pathname) && !getSessionCookie(request)) {
    const signIn = new URL("/", request.url);
    signIn.searchParams.set("next", pathname + request.nextUrl.search);
    return NextResponse.redirect(signIn);
  }

  // The system admin's pages send a visitor with no session cookie to the
  // system admin's own sign-in, and answer a chapter account 404 here, before
  // the page starts and Next has sent 200. The layout checks again.
  if (
    (pathname === "/system" || pathname.startsWith("/system/")) &&
    pathname !== "/system/sign-in"
  ) {
    if (!getSessionCookie(request)) {
      return NextResponse.redirect(new URL("/system/sign-in", request.url));
    }
    const visit = await systemAdminVisit(request.headers, getDb(), getAuth());
    if (visit === "member") {
      return NextResponse.rewrite(new URL("/_not-found", request.url));
    }
  }

  // `/` is home for a signed-in member and the static sign-in screen for
  // everyone else, chosen from the cookie alone so no database read is needed.
  if (pathname === "/" && !getSessionCookie(request)) {
    return NextResponse.rewrite(
      new URL(`/sign-in${request.nextUrl.search}`, request.url),
    );
  }

  // Test-only pages and switched-off features answer 404 before they render.
  if (
    pathname === NOTIFICATION_GONE ||
    (await featureGate(pathname, request.headers)) === "not-found"
  ) {
    // Next's own not-found route: it renders app's not-found page with a 404.
    // It isn't a documented rewrite target, but the switches-off e2e spec
    // checks the 404, so a Next upgrade that changes it fails CI.
    return NextResponse.rewrite(new URL("/_not-found", request.url));
  }
  // Overwritten on every request, so a visitor can't supply their own.
  const forwarded = new Headers(request.headers);
  forwarded.set(PATH_HEADER, pathname + request.nextUrl.search);
  return NextResponse.next({ request: { headers: forwarded } });
}

export const config = {
  // Every page, for the content security policy, which also covers every
  // feature's paths (server/features/list.ts); they're listed too, so a
  // narrower first entry can't drop them. Built files, images and Better
  // Auth's API need neither.
  matcher: [
    "/((?!_next/static|_next/image|api/|favicon.ico).*)",
    "/settings/chapter/:path*",
    "/settings/google-calendar/:path*",
    "/notifications/:path*",
    "/members/:path*",
    "/profile/:path*",
    "/free-time/:path*",
    "/requirements/:path*",
  ],
};
