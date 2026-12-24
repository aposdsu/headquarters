import { vi } from "vitest";
import type { createAuth } from "@/server/auth.ts";

// Google's side of signing in and connecting, faked, through Better Auth's own
// endpoints: the request that sends a browser to Google, and the one Google
// sends it back with.

type Auth = ReturnType<typeof createAuth>;

const BASE = "http://localhost:3000";
let ip = 0;

/** The cookies an answer leaves in the browser: the last one of each name. */
export function cookiesFrom(res: Response) {
  const kept = new Map(
    res.headers.getSetCookie().map((c) => {
      const [pair] = c.split(";");
      const at = pair!.indexOf("=");
      return [pair!.slice(0, at), pair!.slice(at + 1)];
    }),
  );
  return [...kept]
    .filter(([name, value]) => value && !name.includes("session_data"))
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

/** Answers for Google: whoever comes is this account. */
export function fakeGoogle(account: { sub: string; email: string }) {
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      return Response.json({
        access_token: "made-up-access",
        token_type: "Bearer",
        expires_in: 3600,
        scope: "openid email profile",
      });
    }
    if (url === "https://openidconnect.googleapis.com/v1/userinfo") {
      return Response.json({ ...account, email_verified: true });
    }
    throw new Error(`Nothing answers ${url}`);
  });
}

/** Sends a signed-in browser to Google to connect it, as Settings does. */
export const startConnecting = (auth: Auth, cookie: string) =>
  auth.api.linkSocialAccount({
    headers: new Headers({ cookie, origin: BASE }),
    body: {
      provider: "google",
      callbackURL: "/settings/account?connected=1",
      errorCallbackURL: "/settings/account",
    },
    asResponse: true,
  });

/** Google sending the browser back to what `started` began. */
export async function comeBack(auth: Auth, started: Response, cookie = "") {
  const { url } = (await started.clone().json()) as { url: string };
  const asked = new URL(url).searchParams;
  const back = new URL(asked.get("redirect_uri")!);
  back.searchParams.set("code", "made-up-code");
  back.searchParams.set("state", asked.get("state")!);
  return auth.handler(
    new Request(back, {
      headers: {
        // An address of its own, so no limit on tries answers instead.
        "x-forwarded-for": `192.0.2.${++ip % 250}`,
        cookie: [cookie, cookiesFrom(started)].filter(Boolean).join("; "),
      },
    }),
  );
}
