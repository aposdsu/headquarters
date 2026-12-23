/**
 * Whether a request comes from HQ's own pages. Next.js checks this for Server
 * Actions; a route handler that changes something checks it itself, so another
 * site can't send the request with a member's cookies. Browsers always send an
 * Origin with a POST.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  const host =
    request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host || !URL.canParse(origin)) return false;
  return new URL(origin).host === host;
}
