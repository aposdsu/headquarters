import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { permissionName } from "@/lib/google-permissions";
import { connectGoogleAccount } from "@/server/actions/google-connection";
import { getDb } from "@/server/db";
import {
  CALLBACK_PATH,
  CONNECT_COOKIE,
  expectedAddress,
  finishConnect,
  giveBackAccess,
  GOOGLE_PAGE,
  WRONG_ACCOUNT_COOKIE,
} from "@/server/google/connect";
import { mayManageGoogle } from "@/server/google/guard";
import { isGoogleAccount } from "@/server/google/tokens";
import { deliverSoon } from "@/server/jobs/outbox";
import { appUrl } from "@/server/jobs/qstash";
import { getRequestActor, getRequestAccess } from "@/server/request";

// Where Google sends an admin back after signing in as one of HQ's accounts
// (server/google/connect.ts). Whatever happens, they land on the Google
// connection screen, which says how it went.

export async function GET(request: Request) {
  const back = (result: string, extra: Record<string, string> = {}) => {
    const url = new URL(GOOGLE_PAGE, request.url);
    url.searchParams.set("result", result);
    for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
    const response = NextResponse.redirect(url);
    response.cookies.delete({ name: CONNECT_COOKIE, path: "/api/google" });
    return response;
  };

  // Reads the request first, so the route is never built ahead of time.
  const access = await getRequestAccess();
  const db = getDb();
  // Refused before anything is traded with Google, so nothing is kept.
  if (!(await mayManageGoogle(db, access))) {
    return back("refused");
  }

  const query = new URL(request.url).searchParams;
  const [nonce, account] =
    (await cookies()).get(CONNECT_COOKIE)?.value.split(".") ?? [];
  if (!nonce || query.get("state") !== nonce || !isGoogleAccount(account)) {
    return back("failed");
  }
  if (query.get("error") === "access_denied") return back("cancelled");
  const code = query.get("code");
  if (query.get("error") || !code) return back("failed");

  const address = await expectedAddress(db, account);
  if (!address) return back("failed");
  const result = await finishConnect(db, {
    code,
    redirectUri: appUrl(CALLBACK_PATH),
    account,
    address,
  });
  if (result.kind === "wrong-account") {
    const response = back("wrong-account", { account });
    response.cookies.set(WRONG_ACCOUNT_COOKIE, result.signedInAs, {
      httpOnly: true,
      sameSite: "lax",
      secure: new URL(request.url).protocol === "https:",
      path: GOOGLE_PAGE,
      maxAge: 60,
    });
    return response;
  }
  if (result.kind === "missing-permission") {
    return back("missing-permission", {
      account,
      missing: result.missing.map(permissionName).join(","),
    });
  }
  if (result.kind === "failed") return back("failed");

  const saved = await connectGoogleAccount(db, await getRequestActor(), {
    account,
    email: result.email,
    refreshToken: result.refreshToken,
    scopes: result.scopes,
  });
  if (!saved.ok) {
    // Such as when the address changed meanwhile.
    await giveBackAccess(db, {
      email: result.email,
      token: result.refreshToken,
    });
    return back("failed");
  }
  // What was waiting for this account goes out now.
  if (saved.data.waiting > 0) await deliverSoon();
  return back("connected", {
    account,
    waiting: String(saved.data.waiting),
  });
}
