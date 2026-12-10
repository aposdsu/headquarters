// For uptime checks. It never touches the database, so a check can't wake
// Neon or spend its free hours (docs/adr/0004).
export function GET(request: Request) {
  // Reading the request stops Next prerendering this route, so the answer
  // comes from a running function each time, not from a file made at build.
  void request.url;
  return new Response("OK", {
    headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
  });
}
