// Google's addresses, swapped for the fake Google's in end-to-end tests. Only
// a server running test pages (APP_TEST_PAGES=1) reads GOOGLE_TEST_URL, and
// production refuses to start with it set (server/features/startup.ts).

type Env = Record<string, string | undefined>;

function fakeGoogle(env: Env): string | null {
  return env.APP_TEST_PAGES === "1" && env.GOOGLE_TEST_URL
    ? env.GOOGLE_TEST_URL.replace(/\/$/, "")
    : null;
}

/** `url` as given, or the same path and query on the fake Google in tests. */
export function googleUrl(url: string, env: Env = process.env): string {
  const fake = fakeGoogle(env);
  if (!fake) return url;
  const { pathname, search } = new URL(url);
  return `${fake}${pathname}${search}`;
}

/** Where the browser goes for Google's permission screen: Google, or the fake. */
export function googleConsentOrigin(env: Env = process.env): string {
  return fakeGoogle(env) ?? "https://accounts.google.com";
}

/** Where the browser sends a file it uploads to Drive: Google, or the fake. */
export function googleUploadOrigin(env: Env = process.env): string {
  return new URL(googleUrl("https://www.googleapis.com/", env)).origin;
}

/** Where Google's browser scripts for the file picker and its sign-in load from. */
export function googleScriptOrigins(env: Env = process.env): string {
  const fake = fakeGoogle(env);
  return fake
    ? new URL(fake).origin
    : "https://apis.google.com https://accounts.google.com https://www.gstatic.com";
}

/**
 * The frames the file picker opens and the file preview shows (Google's
 * viewer for Drive files and PDFs): Google's, or the fake Google's.
 */
export function googleFrameOrigins(env: Env = process.env): string {
  const fake = fakeGoogle(env);
  return fake
    ? new URL(fake).origin
    : "https://docs.google.com https://drive.google.com https://accounts.google.com";
}
