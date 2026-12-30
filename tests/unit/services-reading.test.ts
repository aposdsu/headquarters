import { describe, expect, it } from "vitest";
import { lastDays, pageNameOf } from "../../server/posthog-counts.ts";
import {
  SERVICES,
  SERVICE_SLUGS,
  domainOf,
  repositoryLink,
  serviceFor,
} from "../../server/services/list.ts";
import { readStatusPage } from "../../server/services/status-pages.ts";

const answering = (body: unknown, status = 200) =>
  (async () =>
    new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("the services", () => {
  it("lists every service once, in the order the ones that stop the app come first", () => {
    expect(SERVICES.map((s) => s.slug)).toEqual([...SERVICE_SLUGS]);
    expect(SERVICE_SLUGS.slice(0, 4)).toEqual([
      "vercel",
      "neon",
      "qstash",
      "domain",
    ]);
  });

  it("names the domain from the app's address", () => {
    expect(domainOf({ BETTER_AUTH_URL: "https://app.example.org" })).toBe(
      "example.org",
    );
    expect(domainOf({ BETTER_AUTH_URL: "http://localhost:3000" })).toBeNull();
    expect(domainOf({ BETTER_AUTH_URL: "http://127.0.0.1:3000" })).toBeNull();
    expect(
      domainOf({
        BETTER_AUTH_URL: "https://app.example.org",
        CLOUDFLARE_DOMAIN: "other.org",
      }),
    ).toBe("other.org");
    expect(serviceFor("domain", { CLOUDFLARE_DOMAIN: "x.org" }).name).toBe(
      "x.org",
    );
  });

  it("links a file to the code's repository, a folder as a tree", () => {
    const env = { GITHUB_APP_REPOSITORY: "owner/repo" };
    expect(repositoryLink("docs/accounts.md", env)).toBe(
      "https://github.com/owner/repo/blob/main/docs/accounts.md",
    );
    expect(repositoryLink("README.md#restoring-a-backup", env)).toBe(
      "https://github.com/owner/repo/blob/main/README.md#restoring-a-backup",
    );
    expect(repositoryLink("docs/adr", env)).toBe(
      "https://github.com/owner/repo/tree/main/docs/adr",
    );
    expect(repositoryLink("docs/accounts.md", {})).toBe("https://github.com");
  });
});

describe("PostHog's counts", () => {
  it("names a page by the menu page it's under, so an id or email in it is never shown", () => {
    expect(pageNameOf("/")).toBe("Home");
    expect(pageNameOf("/events")).toBe("Events");
    expect(pageNameOf("/members/leak@example.test")).toBe("Members");
    expect(pageNameOf("/leak@example.test")).toBeNull();
  });

  it("counts the 13 whole days before today, oldest first", () => {
    const days = lastDays(new Date("2026-03-15T10:00:00Z"));
    expect(days).toHaveLength(13);
    expect(days[0]).toBe("2026-03-02");
    expect(days.at(-1)).toBe("2026-03-14");
  });
});

describe("status pages", () => {
  it("reads a Statuspage summary", async () => {
    const env = {};
    await expect(
      readStatusPage("github", {
        env,
        fetch: answering({ status: { indicator: "none" } }),
      }),
    ).resolves.toBe("working");
    await expect(
      readStatusPage("github", {
        env,
        fetch: answering({ status: { indicator: "minor" } }),
      }),
    ).resolves.toBe("problem");
  });

  it("finds a Google incident that hasn't ended", async () => {
    const over = [{ end: "2026-03-01T00:00:00Z" }];
    await expect(
      readStatusPage("google-cloud", { env: {}, fetch: answering(over) }),
    ).resolves.toBe("working");
    await expect(
      readStatusPage("google-cloud", {
        env: {},
        fetch: answering([...over, { begin: "2026-03-15T00:00:00Z" }]),
      }),
    ).resolves.toBe("problem");
  });

  it("has none for a service without one, and throws when one doesn't answer", async () => {
    await expect(readStatusPage("neon", { env: {} })).resolves.toBeNull();
    await expect(
      readStatusPage("vercel", { env: {}, fetch: answering({}, 503) }),
    ).rejects.toThrow();
  });
});
