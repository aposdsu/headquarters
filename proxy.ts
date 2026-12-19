import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { PATH_HEADER } from "@/app/(app)/_shell/path-header";
import { isSignedInPath } from "@/server/menu";
import { guardDesignRequest, NOINDEX } from "@/lib/design-access";
import { contentSecurityPolicy } from "@/server/csp";
import { eventsGate } from "@/server/events-gate";
import { featureGate } from "@/server/features/gate";
import { groupEmailGate } from "@/server/group-email-gate";
import { NOTIFICATION_GONE } from "@/server/notifications/model";
import { requirementsGate } from "@/server/requirements-gate";
import { systemGate } from "@/server/system-gate";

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

  // The system admin's pages: its own sign-in, and not found for chapter accounts.
  const system = await systemGate(pathname, request.headers);
  if (system === "sign-in") {
    return NextResponse.redirect(new URL("/system/sign-in", request.url));
  }

  // `/` is home for a signed-in member and the static sign-in screen for
  // everyone else, chosen from the cookie alone so no database read is needed.
  if (pathname === "/" && !getSessionCookie(request)) {
    return NextResponse.rewrite(
      new URL(`/sign-in${request.nextUrl.search}`, request.url),
    );
  }

  // `/help` is a static page for everyone, and for a signed-in member the same
  // text inside the app shell, chosen from the cookie alone so the static page
  // never needs a database read.
  if (pathname === "/help" && getSessionCookie(request)) {
    return NextResponse.rewrite(new URL("/help/in-app", request.url), {
      request: { headers: withPath(request) },
    });
  }

  // Test-only pages, switched-off features, the system admin's pages for
  // chapter accounts, a requirement's pages for members who can't set
  // requirements, an event's pages for members who may not see it, and a
  // group email's page for members who can't email a group answer 404 before
  // they render.
  if (
    system === "not-found" ||
    pathname === NOTIFICATION_GONE ||
    (await featureGate(pathname, request.headers)) === "not-found" ||
    (await requirementsGate(pathname, request.headers)) === "not-found" ||
    (await eventsGate(request.method, pathname, request.headers)) ===
      "not-found" ||
    (await groupEmailGate(pathname, request.headers)) === "not-found"
  ) {
    // Next's own not-found route: it renders app's not-found page. It isn't a
    // documented rewrite target, but the switches-off e2e spec checks the 404,
    // so a Next upgrade that changes it fails CI. The status is set here
    // because the route alone answers a client-side navigation with 200.
    return NextResponse.rewrite(new URL("/_not-found", request.url), {
      status: 404,
    });
  }
  return NextResponse.next({ request: { headers: withPath(request) } });
}

/** The request's headers with its path set, overwritten so a visitor can't supply their own. */
function withPath(request: NextRequest): Headers {
  const forwarded = new Headers(request.headers);
  forwarded.set(PATH_HEADER, request.nextUrl.pathname + request.nextUrl.search);
  return forwarded;
}

export const config = {
  // Every page, for the content security policy, which also covers every
  // feature's paths (server/features/list.ts); they're listed too, so a
  // narrower first entry can't drop them. Built files, images and Better
  // Auth's API need neither.
  matcher: [
    "/((?!_next/static|_next/image|api/|favicon.ico).*)",
    "/setup/:path*",
    "/settings/chapter/:path*",
    "/settings/google-calendar/:path*",
    "/notifications/:path*",
    "/settings/notifications/:path*",
    "/members/:path*",
    "/members/invitations/:path*",
    "/members/import/:path*",
    "/members/update/:path*",
    "/members/removed/:path*",
    "/members/family-tree/:path*",
    "/profile/:path*",
    "/settings/chapter/profile-fields/:path*",
    "/free-time/:path*",
    "/calendar/:path*",
    "/requirements/:path*",
    "/admin/audit/:path*",
    "/groups/:path*",
    "/reset-required/:path*",
    "/invite/:path*",
    "/welcome/:path*",
    "/permissions/:path*",
    "/two-step/:path*",
    "/settings/account/two-step/:path*",
    "/events/:path+",
    "/closing-queue/:path*",
    "/events/:part/check-in/:path*",
    "/events/:part/carpools/:path*",
    "/check-in/:path*",
    "/settings/chapter/check-in/:path*",
    "/settings/chapter/calendars/:path*",
    "/settings/chapter/calendars/subscribe/:path*",
    "/settings/chapter/calendars/subscribed/:path*",
    "/settings/chapter/events/:path*",
    "/reports/:path*",
    "/reports/progress/:path*",
    "/reports/attendance/:path*",
    "/reports/member-details/:path*",
    "/reports/custom/:path*",
    "/reports/new/:path*",
    "/reports/:path+",
    "/announcements/:path*",
    "/owe/:path*",
    "/money/:path*",
    "/money/budgets/:path*",
    "/store/:path*",
    "/files/:path*",
    "/leaderboards/:path*",
    "/group-email/:path*",
    "/tasks/:path+",
    "/tasks/:part/form/:path*",
    "/tasks/:part/answer/:path*",
  ],
};
