// Helpers for the Services and Help specs. Not a test file.
//
// The stand-ins: Neon keeps fake-neon-server.ts and GitHub (also Vercel's deploy
// status) fake-github-server.ts, both extended for the Services page. The rest
// is tests/acceptance/fake-services-server.ts, on the port after the messages
// service's (E2E_PORT, or 3100, plus 9): Cloudflare's API (audit log, domain
// registrar), PostHog's query and every service's status page, with a made-up
// key for each, so nothing ever calls a real service. Its control API:
//   POST /__fake/set     {service, mode}  mode: "ok" | "problem" ("problem": the service's
//                        own status page reports an incident, so the app shows "Problem")
//   POST /__fake/reset   every service back to "ok"
//   GET  /__fake/reads?service=<slug>  how many reads the app made of that service
//   GET  /__fake/changes  how many requests of any service were not reads (always 0)
//   GET  /__fake/health
// Its PostHog answer to the query call includes a person's email in the raw rows
// (leak@example.test), as the real one does, so a page that shows names can fail.
//
// Slugs (the address /system/services/<slug>), in the Services page's order:
// vercel, neon, qstash, domain, cloudflare, google-workspace, google-cloud,
// google-search-console, github, posthog.
//   - "qstash": the e2e settings give the app no key for it, so it is the service with no key.
//   - "domain": read from the fake Cloudflare registrar: paid until 2027-06-15, renews by itself.
//   - "google-search-console": it has no numbers the app can read.
import { existsSync } from "node:fs";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { expect } from "../support/test";
import { isPhone } from "./shell-helpers";

const base = Number(process.env.E2E_PORT || 3100);
export const servicesURL = `http://localhost:${base + 9}`;
const githubFakeURL = `http://localhost:${base + 6}`;
const neonFakeURL = `http://localhost:${base + 5}`;

export const SERVICES = [
  { slug: "vercel", name: /Vercel/ },
  { slug: "neon", name: /Neon/ },
  { slug: "qstash", name: /QStash/ },
  { slug: "domain", name: /example\.org/ },
  { slug: "cloudflare", name: /Cloudflare/ },
  { slug: "google-workspace", name: /Google Workspace/ },
  { slug: "google-cloud", name: /Google Cloud/ },
  { slug: "google-search-console", name: /Search Console/ },
  { slug: "github", name: /GitHub/ },
  { slug: "posthog", name: /PostHog/ },
] as const;

export const NO_KEY_SERVICE = "qstash";
export const NO_NUMBERS_SERVICE = "google-search-console";

export async function setService(service: string, mode: "ok" | "problem") {
  const res = await fetch(`${servicesURL}/__fake/set`, {
    method: "POST",
    body: JSON.stringify({ service, mode }),
  });
  expect(res.ok).toBe(true);
}

export async function resetServices() {
  await fetch(`${servicesURL}/__fake/reset`, { method: "POST" });
}

async function readsAt(url: string, service: string): Promise<number> {
  const res = await fetch(`${url}/__fake/reads?service=${service}`);
  return ((await res.json()) as { reads: number }).reads;
}

/** Reads of a service: its own API's plus its status page's. */
export async function serviceReads(service: string): Promise<number> {
  const own =
    service === "github" || service === "vercel"
      ? await readsAt(githubFakeURL, service)
      : service === "neon"
        ? await readsAt(neonFakeURL, "neon")
        : 0;
  return own + (await readsAt(servicesURL, service));
}

export async function requestsThatChange(): Promise<number> {
  const res = await fetch(`${servicesURL}/__fake/changes`);
  return ((await res.json()) as { changes: number }).changes;
}

/** A service's line: a table row on a computer, its box's row on a phone. */
export function lineOf(page: Page, name: RegExp): Locator {
  return isPhone(page)
    ? page.getByRole("link", { name }).first()
    : page.getByRole("row", { name });
}

/** The smallest element holding `text` and a link called `link`: the message around it. */
export function messageWithLink(
  page: Page,
  text: string | RegExp,
  link: string | RegExp,
): Locator {
  return page
    .getByText(text)
    .first()
    .locator(`xpath=ancestor-or-self::*[.//a][1]`)
    .filter({ has: page.getByRole("link", { name: link }) });
}

/** The repository file a documentation link points at, or null for any other address. */
export function repoFileOf(href: string): string | null {
  const m = href.match(
    /^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:blob|tree)\/[^/]+\/(.+?)(?:#.*)?$/,
  );
  return m ? m[1] : null;
}

export const repoFileExists = (file: string) =>
  existsSync(path.resolve(process.cwd(), file));
