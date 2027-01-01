import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// A route handler that changes something checks the request's origin itself
// (server/same-origin.ts), so another site can't send it with a member's
// cookies. These routes answer to something other than a signed-in browser.
const EXEMPT: Record<string, string> = {
  "app/api/auth/[...all]/route.ts": "Better Auth checks origins itself",
  "app/api/system-auth/[...all]/route.ts": "Better Auth checks origins itself",
  "app/api/error-check/route.ts":
    "fails on purpose and changes nothing; not found for anyone else",
  "app/api/jobs/deliver/route.ts": "called by the job queue, signed",
  "app/api/jobs/sweep/route.ts": "called by the job queue, signed",
  "app/api/messages/push/route.ts": "called by the messages service, signed",
  "app/api/messages/removed/route.ts": "called by the messages service, signed",
  "app/api/messages/restored/route.ts":
    "called by the messages service, signed",
  "app/test/mocks/google/decide/route.ts": "test stand-in, not in production",
  "app/test/mocks/outside/[...path]/route.ts":
    "test stand-in, not in production",
  "app/test/mocks/picker/route.ts": "test stand-in, not in production",
  "app/unsubscribe/[token]/one-click/route.ts":
    "mail providers post it without an Origin",
};

const CHANGES =
  /export\s+(?:async\s+)?(?:function|const)\s+(?:POST|PUT|PATCH|DELETE)\b|export\s*\{[^}]*\bas\s+(?:POST|PUT|PATCH|DELETE)\b/;

it("every route that changes something checks the request's origin", () => {
  const routes = globSync("app/**/route.ts").map((p) =>
    p.replaceAll("\\", "/"),
  );
  const missing = routes.filter((file) => {
    const source = readFileSync(file, "utf8");
    return (
      CHANGES.test(source) &&
      !(file in EXEMPT) &&
      !/isSameOrigin\(/.test(source)
    );
  });
  expect(missing, "call isSameOrigin(request) first in each").toEqual([]);
});

it("lists only routes that exist and change something", () => {
  for (const file of Object.keys(EXEMPT)) {
    expect(CHANGES.test(readFileSync(file, "utf8")), file).toBe(true);
  }
});
