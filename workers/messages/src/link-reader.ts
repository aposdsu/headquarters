import { DurableObject } from "cloudflare:workers";
import { isSignInPage, outsideUrl } from "../../../lib/links/address.ts";
import { choosePreview, siteOf } from "../../../lib/links/page.ts";
import {
  isRedirect,
  MAX_REDIRECTS,
  READ_TIMEOUT_MS,
} from "../../../lib/links/reading.ts";
import { tagsOf } from "./link-page.ts";
import { logFailure } from "./log.ts";

/** What a page gives for its link's card. */
export type FoundPage = {
  site: string;
  title: string;
  video: boolean;
};

/** Never anything that says whose visit it is, or which chat it's for. */
const HEADERS = {
  accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
  "accept-language": "en",
  "user-agent": "Mozilla/5.0 (compatible; HQLinkPreview/1.0)",
};

/**
 * An address that may be visited, or null. Every address goes through here
 * before it's asked for: the link's own, each one it's sent on to, and its
 * picture's.
 */
export function mayVisit(
  raw: string | URL,
  own: readonly string[],
  base?: URL,
): URL | null {
  const url = outsideUrl(raw, own, base);
  return url && !isBesideOwn(url, own) ? url : null;
}

/**
 * Whether it's another Worker of the account one of ours is in: each has a name
 * under the account's own on workers.dev, the previews' copy too.
 */
function isBesideOwn(url: URL, own: readonly string[]): boolean {
  const accountOf = (host: string) =>
    /(?:^|\.)([^.]+\.workers\.dev)\.?$/i.exec(host)?.[1]?.toLowerCase();
  const account = accountOf(url.hostname);
  return (
    account !== undefined &&
    own.some((one) => accountOf(new URL(one).hostname) === account)
  );
}

/**
 * Asks for an address. A service running on someone's computer is given the
 * address of a made-up web, and then visits only that, for hosts ending in
 * ".test", which no real site can have. There, Cloudflare doesn't keep a Worker
 * from private addresses, and no test may read a real site.
 */
async function visit(
  url: URL,
  testWeb: string | undefined,
  signal: AbortSignal,
): Promise<Response | null> {
  const isTest = url.hostname.endsWith(".test");
  if (testWeb && !isTest) return null;
  const asked = testWeb
    ? `http://${testWeb}${url.pathname}${url.search}`
    : url.href;
  try {
    return await fetch(asked, {
      headers: { ...HEADERS, ...(testWeb && { "x-test-host": url.host }) },
      redirect: "manual",
      signal,
    });
  } catch {
    // A site that isn't there or breaks off is an everyday thing.
    return null;
  }
}

/**
 * Reads the page behind a link, one object for each address, so a slow site
 * holds up nobody's messages. It keeps nothing.
 *
 * It can't look up where a name leads, as HQ's own reader does. Cloudflare
 * refuses a Worker every private address, by its own check of the name.
 */
export class LinkReader extends DurableObject<Env> {
  private reading: Promise<FoundPage | null> | null = null;

  /**
   * What the page gives for a card, or null for a plain link. Whoever asks
   * while it's being read gets the same answer, from the one visit. `own` are
   * the addresses that are HQ's or the service's.
   */
  async read(
    address: string,
    own: readonly string[],
  ): Promise<FoundPage | null> {
    this.reading ??= this.readOnce(address, own).finally(() => {
      this.reading = null;
    });
    return this.reading;
  }

  private async readOnce(
    address: string,
    own: readonly string[],
  ): Promise<FoundPage | null> {
    // Not `AbortSignal.timeout`: its timer runs on after an answer, and the
    // object can't sleep while one does.
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), READ_TIMEOUT_MS);
    const late = new Promise<null>((resolve) =>
      stop.signal.addEventListener("abort", () => resolve(null)),
    );
    const page = this.page(address, own, stop.signal).catch((error) => {
      if (!stop.signal.aborted) logFailure("read a link", error);
      return null;
    });
    try {
      return await Promise.race([page, late]);
    } finally {
      clearTimeout(timer);
      // Whatever is still arriving isn't wanted.
      stop.abort();
    }
  }

  private async page(
    address: string,
    own: readonly string[],
    signal: AbortSignal,
  ): Promise<FoundPage | null> {
    const went = await this.go(address, own, signal);
    if (!went) return null;
    const { url, response } = went;
    // One that breaks off, or that the parser can't take, gives nothing.
    const tags = await tagsOf(response).catch(() => null);
    const chosen = tags && choosePreview(tags, url.href);
    if (!chosen) return null;
    const { title, video } = chosen;
    // The link's own site and not where it led: that's the address being shown.
    return { site: siteOf(new URL(address)), title, video };
  }

  /** Goes to an address and on to wherever it's sent, each one checked first. */
  private async go(
    raw: string,
    own: readonly string[],
    signal: AbortSignal,
  ): Promise<{ url: URL; response: Response } | null> {
    const { LINK_TEST_ADDRESS } = this.env as Env & {
      LINK_TEST_ADDRESS?: string;
    };
    let url = mayVisit(raw, own);
    for (let sent = 0; url && sent <= MAX_REDIRECTS; sent += 1) {
      if (isSignInPage(url)) return null;
      const response = await visit(url, LINK_TEST_ADDRESS, signal);
      if (!response) return null;
      const to = response.headers.get("location");
      if (response.ok) return { url, response };
      if (!isRedirect(response.status) || !to) return null;
      url = mayVisit(to, own, url);
    }
    return null;
  }
}
