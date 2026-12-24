import { DurableObject } from "cloudflare:workers";
import { isSignInPage, outsideUrl } from "../../../lib/links/address.ts";
import { choosePreview, siteOf } from "../../../lib/links/page.ts";
import { readPicture, type Picture } from "../../../lib/links/picture.ts";
import {
  IMAGE_MAX_BYTES,
  isRedirect,
  MAX_REDIRECTS,
  READ_TIMEOUT_MS,
  readUpTo,
} from "../../../lib/links/reading.ts";
import { fileKey } from "../../../lib/messages/files.ts";
import { chunksOf, tagsOf } from "./link-page.ts";
import { logFailure } from "./log.ts";

/** What a page gives for its link's card. */
export type FoundPage = {
  /** The link's own site and not where it led: that's the address being shown. */
  site: string;
  title: string;
  video: boolean;
};

/** A page's picture, as it's kept in the bucket for one card. */
export type KeptPicture = Picture & { id: string; size: number };

/** What one visit found. The picture comes after the page, or not at all. */
type Found = {
  page: FoundPage | null;
  picture: (Picture & { bytes: Uint8Array<ArrayBuffer> }) | null;
};

const PAGES = "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1";
const PICTURES = "image/webp,image/png,image/jpeg;q=0.9,*/*;q=0.1";

/** Never anything that says whose visit it is, or which chat it's for. */
const HEADERS = {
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
  accept: string,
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
      headers: {
        ...HEADERS,
        accept,
        ...(testWeb && { "x-test-host": url.host }),
      },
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
 * holds up nobody's messages. All it keeps is the page's picture, in the
 * bucket, so members see that copy and never ask the site for theirs.
 *
 * It can't look up where a name leads, as HQ's own reader does. Cloudflare
 * refuses a Worker every private address, by its own check of the name.
 */
export class LinkReader extends DurableObject<Env> {
  private reading: Promise<Found> | null = null;

  /**
   * What the page gives for a card, or null for a plain link. Whoever asks
   * while it's being read gets the same answer, from the one visit. `own` are
   * the addresses that are HQ's or the service's. Each has a picture of their
   * own, to be erased with their card and nobody else's.
   */
  async read(
    address: string,
    own: readonly string[],
  ): Promise<(FoundPage & { picture: KeptPicture | null }) | null> {
    this.reading ??= this.readOnce(address, own).finally(() => {
      this.reading = null;
    });
    const { page, picture } = await this.reading;
    return page && { ...page, picture: picture && (await this.keep(picture)) };
  }

  private async keep({
    bytes,
    ...picture
  }: NonNullable<Found["picture"]>): Promise<KeptPicture | null> {
    const id = crypto.randomUUID();
    try {
      await this.env.FILES.put(fileKey({ of: "link", id }), bytes, {
        httpMetadata: { contentType: picture.type },
      });
    } catch (error) {
      // The card is still worth showing.
      logFailure("keep a link's picture", error);
      return null;
    }
    return { id, size: bytes.byteLength, ...picture };
  }

  private async readOnce(
    address: string,
    own: readonly string[],
  ): Promise<Found> {
    const found: Found = { page: null, picture: null };
    const stop = new AbortController();
    // Not `AbortSignal.timeout`: its timer runs on after an answer, and the
    // object can't sleep while one does.
    let timer: ReturnType<typeof setTimeout>;
    const late = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, READ_TIMEOUT_MS);
    });
    const read = this.find(found, address, own, stop.signal).catch((error) => {
      if (!stop.signal.aborted) logFailure("read a link", error);
    });
    try {
      await Promise.race([read, late]);
      // As it is now: what comes in later is too late.
      return { ...found };
    } finally {
      clearTimeout(timer!);
      // Whatever is still arriving isn't wanted.
      stop.abort();
    }
  }

  /** Notes the page as soon as it's read, and then its picture. */
  private async find(
    found: Found,
    address: string,
    own: readonly string[],
    signal: AbortSignal,
  ): Promise<void> {
    const went = await this.go(address, PAGES, own, signal);
    if (!went) return;
    const { url, response } = went;
    // One that breaks off, or that the parser can't take, gives nothing.
    const tags = await tagsOf(response).catch(() => null);
    const chosen = tags && choosePreview(tags, url.href);
    if (!chosen) return;
    const { title, video, imageUrl } = chosen;
    found.page = { site: siteOf(new URL(address)), title, video };
    if (imageUrl) found.picture = await this.picture(imageUrl, own, signal);
  }

  private async picture(
    address: string,
    own: readonly string[],
    signal: AbortSignal,
  ): Promise<Found["picture"]> {
    const went = await this.go(address, PICTURES, own, signal);
    if (!went?.response.body) return null;
    const bytes = await readUpTo(
      chunksOf(went.response.body),
      IMAGE_MAX_BYTES,
      "refuse",
    ).catch(() => null);
    const picture = bytes && readPicture(bytes);
    return picture && { ...picture, bytes };
  }

  /** Goes to an address and on to wherever it's sent, each one checked first. */
  private async go(
    raw: string,
    accept: string,
    own: readonly string[],
    signal: AbortSignal,
  ): Promise<{ url: URL; response: Response } | null> {
    const { LINK_TEST_ADDRESS } = this.env as Env & {
      LINK_TEST_ADDRESS?: string;
    };
    let url = mayVisit(raw, own);
    for (let sent = 0; url && sent <= MAX_REDIRECTS; sent += 1) {
      if (isSignInPage(url)) return null;
      const response = await visit(url, accept, LINK_TEST_ADDRESS, signal);
      if (!response) return null;
      const to = response.headers.get("location");
      if (response.ok) return { url, response };
      if (!isRedirect(response.status) || !to) return null;
      url = mayVisit(to, own, url);
    }
    return null;
  }
}
