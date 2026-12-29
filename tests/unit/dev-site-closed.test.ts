import { afterEach, expect, it, vi } from "vitest";
import { checkClosed, Stop } from "../../scripts/dev-site.ts";

// Nobody opens the dev site without the secret. Vercel is a stand-in.

const SITE = "https://app-git-staging-team.vercel.app";
const BUILD = "https://app-abc123-team.vercel.app";

/** Answers each address with its statuses in turn, 0 for none; the last repeats. */
function answering(statuses: Record<string, number[]>) {
  vi.stubGlobal("fetch", async (input: string, init: RequestInit) => {
    expect(init.headers).toBeUndefined();
    const left = statuses[new URL(input).origin]!;
    const status = left.length > 1 ? left.shift()! : left[0]!;
    if (status === 0) throw new TypeError("fetch failed");
    return new Response(null, { status });
  });
}
afterEach(() => vi.unstubAllGlobals());

const check = () => checkClosed([SITE, BUILD], { pauseMs: 0 });

it("passes when both addresses ask for a sign-in, after a passing failure too", async () => {
  answering({ [SITE]: [302], [BUILD]: [0, 503, 401] });
  await check();
});

it("stops the release when either address answers without the secret", async () => {
  for (const open of [SITE, BUILD]) {
    answering({ [SITE]: [401], [BUILD]: [401], [open]: [200] });
    await expect(check(), open).rejects.toThrow("anyone can open it");
  }
});

it("stops the release when it can't tell", async () => {
  answering({ [SITE]: [401], [BUILD]: [0] });
  await expect(check()).rejects.toThrow(Stop);
});
