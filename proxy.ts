import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { PATH_HEADER } from "@/server/path-header";
import { isSignedInPath } from "@/server/menu";
import { readsAboutMessages } from "@/server/features/gate";
import { guardDesignRequest, NOINDEX } from "@/lib/design-access";
import { contentSecurityPolicy } from "@/server/csp";
import routeRules from "@/server/route-rules/index.generated";
import { systemGate } from "@/server/system-gate";

/**
 * A file under server/route-rules/: a kind of request that answers 404
 * before its page renders. Each feature's rule is its own file, so adding one
 * edits no shared line.
 */
export type RouteRule = {
  /** When it's checked: lower first, ties by file name. */
  order: number;
  notFound: (request: NextRequest) => boolean | Promise<boolean>;
};

const RULES: readonly RouteRule[] = [...routeRules].sort(
  (a, b) => a.order - b.order,
);

const isSystemPath = (pathname: string) =>
  pathname === "/system" || pathname.startsWith("/system/");

export async function proxy(request: NextRequest) {
  const response = await route(request);
  response.headers.set("Content-Security-Policy", contentSecurityPolicy());
  return response;
}

/**
 * The address with its letters, digits, "-", ".", "_" and "~" written plainly.
 * "%61" and "a" are the same address, and Next opens the same page for both,
 * so everything below, and every page, compares only the plain one.
 */
function plainly(pathname: string): string {
  return pathname.replace(/%[0-9a-f]{2}/gi, (code) => {
    const char = String.fromCharCode(parseInt(code.slice(1), 16));
    return /[\w.~-]/.test(char) ? char : code;
  });
}

/** A slash or backslash written as a code, which no address of the app has. */
const CODED_SLASH = /%(2f|5c)/i;

async function route(request: NextRequest): Promise<Response> {
  const { pathname } = request.nextUrl;
  const plain = plainly(pathname);
  // Addresses are compared plainly, and no page has one of these in its own.
  if (CODED_SLASH.test(plain)) return notFoundPage(request);
  if (plain !== pathname) {
    const url = new URL(request.url);
    url.pathname = plain;
    // Next sends only the path, and a path that starts with two slashes would
    // read as the name of another site. Set first, since setting it can take
    // a "." step out from between them.
    url.pathname = url.pathname.replace(/^\/{2,}/, "/");
    return NextResponse.redirect(url, 308);
  }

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

  // An action checks who's signed in itself and answers "not-signed-in", which
  // the page needs to ask the member to sign in again. Sent to sign in here,
  // its answer would be lost, and what they typed with it.
  if (
    request.method === "POST" &&
    request.headers.has("next-action") &&
    !getSessionCookie(request)
  ) {
    return NextResponse.next({ request: { headers: withPath(request) } });
  }

  // Signed-in pages send a visitor with no session cookie to sign in (`/`),
  // remembering the page. Only the cookie is checked here, never the
  // database; the page itself checks the session.
  // The system admin's pages have their own sign-in, below.
  if (
    isSignedInPath(pathname) &&
    !isSystemPath(pathname) &&
    !getSessionCookie(request)
  ) {
    const signIn = new URL("/", request.url);
    // An event's calendar file only downloads, which would leave the member on
    // the sign-in screen, so signing in opens the event instead.
    const page = pathname.replace(/\/calendar\.ics$/, "");
    signIn.searchParams.set("next", page + request.nextUrl.search);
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

  // The reading pages' text about Messages is in a static copy of each, served
  // at the page's own address while the switch is on.
  if (/^\/(privacy|help)\/with-messages$/.test(pathname)) {
    return notFoundPage(request);
  }
  if (
    (pathname === "/privacy" ||
      (pathname === "/help" && !getSessionCookie(request))) &&
    (await readsAboutMessages(pathname))
  ) {
    return NextResponse.rewrite(
      new URL(`${pathname}/with-messages`, request.url),
    );
  }

  // `/help` is a static page for everyone, and for a signed-in member the same
  // text inside the app shell, chosen from the cookie alone. Only the signed-out
  // page reads the database, above, for whether to include Messages.
  if (pathname === "/help" && getSessionCookie(request)) {
    return NextResponse.rewrite(new URL("/help/in-app", request.url), {
      request: { headers: withPath(request) },
    });
  }

  // The system admin's pages for chapter accounts, then each route rule in
  // order (test-only pages, switched-off features, pages a member may not
  // see), answer 404 before they render.
  if (system === "not-found" || (await notFound(request))) {
    return notFoundPage(request);
  }
  return NextResponse.next({ request: { headers: withPath(request) } });
}

/**
 * Next's own not-found route: it renders app's not-found page. It isn't a
 * documented rewrite target, but the switches-off e2e spec checks the 404, so
 * a Next upgrade that changes it fails CI. The status is set here because the
 * route alone answers a client-side navigation with 200.
 */
const notFoundPage = (request: NextRequest) =>
  NextResponse.rewrite(new URL("/_not-found", request.url), { status: 404 });

/** Whether a route rule answers 404, checking them in order until one does. */
async function notFound(request: NextRequest): Promise<boolean> {
  for (const rule of RULES) {
    if (await rule.notFound(request)) return true;
  }
  return false;
}

/** The request's headers with its path set, overwritten so a visitor can't supply their own. */
function withPath(request: NextRequest): Headers {
  const forwarded = new Headers(request.headers);
  forwarded.set(PATH_HEADER, request.nextUrl.pathname + request.nextUrl.search);
  return forwarded;
}

export const config = {
  // Every page, for the content security policy and the route rules (every
  // feature's paths included; a test checks they all reach the proxy). Built
  // files, images and Better Auth's API need neither, and the blog's public files
  // are read by people and websites that never sign in. Next reads the matcher
  // without running this file, so it stays a written-out constant.
  matcher: ["/((?!_next/static|_next/image|api/|blog-public/|favicon.ico).*)"],
};
