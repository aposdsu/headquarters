import { readUrl } from "./reader.ts";

// Whether a link to a file opens for anyone, without signing in: what the
// Add file dialog checks before a file can be added by link, and what the
// daily shared-file check asks again. Reads only the status and headers,
// through the safe reader, so it never downloads the file.

export type LinkOpens = "public" | "sign-in" | "not-found" | "unreachable";

const SIGN_IN_HOSTS = new Set([
  "accounts.google.com",
  "login.microsoftonline.com",
  "login.microsoft.com",
  "login.live.com",
  "account.live.com",
  "appleid.apple.com",
  "signin.aws.amazon.com",
]);
const SIGN_IN_PATH =
  /(^|\/)(login|log-in|log_in|signin|sign-in|sign_in|servicelogin|sso)(\/|\.|$)/i;

/** Whether an address is a sign-in page, by its host or its path. */
export function isSignInPage(url: URL): boolean {
  return (
    SIGN_IN_HOSTS.has(url.hostname.toLowerCase()) ||
    SIGN_IN_PATH.test(url.pathname)
  );
}

/** What opening a link as a stranger found, and the kind of content it gave. */
export type LinkReach = { opens: LinkOpens; contentType: string };

/** Whether the link opens for anyone, and its content type. Never throws. */
export async function readLinkOpens(
  url: string,
  env: Record<string, string | undefined> = process.env,
): Promise<LinkReach> {
  const read = await readUrl(url, {
    want: "headers",
    env,
    onRedirect: (location) => (isSignInPage(location) ? "stop" : "follow"),
  });
  if (!read.ok) return { opens: "unreachable", contentType: "" };
  const { status, contentType } = read;
  const opens = ((): LinkOpens => {
    if (status >= 300 && status < 400) {
      return isSignInPage(new URL(read.url)) ? "sign-in" : "unreachable";
    }
    if (status === 401 || status === 403) return "sign-in";
    if (status === 404 || status === 410) return "not-found";
    if (status >= 200 && status < 300) {
      return isSignInPage(new URL(read.url)) ? "sign-in" : "public";
    }
    return "unreachable";
  })();
  return { opens, contentType };
}

/** Whether the link opens for anyone. Never throws. */
export async function checkLinkOpens(
  url: string,
  env: Record<string, string | undefined> = process.env,
): Promise<LinkOpens> {
  return (await readLinkOpens(url, env)).opens;
}
