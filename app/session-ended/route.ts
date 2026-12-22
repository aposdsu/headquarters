import { NextResponse, type NextRequest } from "next/server";
import { localPath } from "@/lib/sign-in";
import { getActor } from "@/server/actions/actor";
import { getAuth } from "@/server/auth";
import { getDb } from "@/server/db";

// A signed-in page whose session cookie no longer opens HQ (it expired, was
// signed out elsewhere, or isn't a session) sends the browser here. Better
// Auth's sign-out clears the cookie, then sign-in opens at `/`, remembering
// the page. With the cookie gone the proxy shows the static sign-in screen,
// so `/` and this route can't send the browser back and forth.
export async function GET(request: NextRequest) {
  // Next's router fetches a page before it shows it, and only a page the
  // browser itself loads asks for HTML. After a followed link, an empty answer
  // makes the router load this address in full, so the pages it keeps for Back
  // go too: they hold what the member saw and typed, and whoever signs in next
  // may be someone else. An address just opened (`opened`) has none to clear.
  const { searchParams } = request.nextUrl;
  if (
    !request.headers.get("accept")?.includes("text/html") &&
    !searchParams.has("opened")
  ) {
    return new Response("", {
      headers: { "Content-Type": "text/html", "Cache-Control": "no-store" },
    });
  }
  let next = localPath(searchParams.get("next"));
  // Sign-in itself (`/?next=/events`) keeps the page it was remembering.
  if (next.startsWith("/?")) {
    next = localPath(new URLSearchParams(next.slice(2)).get("next"));
  }
  // Someone who can still use HQ goes straight back, so a link here can't
  // sign anyone out.
  if (await getActor(request.headers, getDb())) {
    return NextResponse.redirect(new URL(next, request.url));
  }
  const ended = await getAuth().api.signOut({
    headers: request.headers,
    asResponse: true,
  });
  const signIn = new URL("/", request.url);
  if (next !== "/") signIn.searchParams.set("next", next);
  const response = NextResponse.redirect(signIn);
  for (const cookie of ended.headers.getSetCookie()) {
    response.headers.append("set-cookie", cookie);
  }
  return response;
}
