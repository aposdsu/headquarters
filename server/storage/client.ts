import { AwsClient } from "aws4fetch";
import { now } from "../clock.ts";
import { forBrowser } from "../mocks/browser.ts";
import { isMadeUp } from "../mocks/on.ts";
import { outsideFetch } from "../mocks/outside.ts";

// HQ's only door to Cloudflare R2: S3 requests signed with
// aws4fetch. Buckets are private: the browser gets links signed for one
// object, and nothing else can read or write. Callers go through the
// stored_files record (server/storage/files.ts), never straight here.

export type Storage = {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  fetch: typeof fetch;
  /** Whether HQ's own mock answers for it, to the browser at an address of HQ's. */
  isMock?: boolean;
};

let override: Storage | null = null;

/** For tests: send every R2 request to a fake. */
export function setStorage(storage: Storage | null): void {
  if (process.env.NODE_ENV === "production") {
    throw new Error("Storage can't be replaced in production.");
  }
  override = storage;
}

export function resetStorage(): void {
  override = null;
}

export function getStorage(): Storage {
  if (override) return override;
  const env = process.env;
  const missing = [
    "R2_ACCOUNT_ID",
    "R2_BUCKET",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
  ].filter((name) => !env[name]);
  if (missing.length) throw new Error(`${missing.join(", ")} isn't set.`);
  const isMock = isMadeUp(env.R2_SECRET_ACCESS_KEY!);
  return {
    // End-to-end tests point HQ at a fake R2; production refuses to start
    // with R2_TEST_URL set (server/features/startup.ts).
    endpoint:
      env.APP_TEST_PAGES === "1" && env.R2_TEST_URL
        ? env.R2_TEST_URL.replace(/\/$/, "")
        : `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    bucket: env.R2_BUCKET!,
    accessKeyId: env.R2_ACCESS_KEY_ID!,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
    region: "auto",
    fetch: isMock ? outsideFetch : (...args) => fetch(...args),
    isMock,
  };
}

const UPLOAD_LINK_SECONDS = 15 * 60;
// Calls that hold a row lock (confirming, deleting) must not wait on R2 forever.
const R2_TIMEOUT_MS = 10_000;
const timeout = () => ({ signal: AbortSignal.timeout(R2_TIMEOUT_MS) });
const DOWNLOAD_LINK_SECONDS = 60 * 60;

function objectUrl(s: Storage, bucket: string, key: string): URL {
  const path = key.split("/").map(encodeURIComponent).join("/");
  return new URL(`${s.endpoint}/${bucket}/${path}`);
}

// Signed with HQ's clock, so a pinned test clock moves links' expiry too.
async function sign(
  s: Storage,
  url: URL,
  init: {
    method: string;
    headers?: Record<string, string>;
    body?: Uint8Array<ArrayBuffer>;
  },
  query?: { expires: number },
): Promise<Request> {
  if (query) url.searchParams.set("X-Amz-Expires", String(query.expires));
  const client = new AwsClient({
    accessKeyId: s.accessKeyId,
    secretAccessKey: s.secretAccessKey,
    service: "s3",
    region: s.region,
  });
  return client.sign(url.toString(), {
    ...init,
    aws: {
      signQuery: !!query,
      // Otherwise aws4fetch leaves content-type and content-length out of
      // the signature, and the link would take any file.
      allHeaders: true,
      datetime: now()
        .toISOString()
        .replace(/[:-]|\.\d{3}/g, ""),
    },
  });
}

const browserUrl = (s: Storage, url: string) =>
  s.isMock ? forBrowser(url) : url;

/** A link the browser PUTs to: only this exact size and type is accepted. */
export async function signUpload(
  key: string,
  size: number,
  contentType: string,
): Promise<{ url: string; bucket: string }> {
  const s = getStorage();
  const request = await sign(
    s,
    objectUrl(s, s.bucket, key),
    {
      method: "PUT",
      headers: {
        "content-type": contentType,
        "content-length": String(size),
      },
    },
    { expires: UPLOAD_LINK_SECONDS },
  );
  return { url: browserUrl(s, request.url), bucket: s.bucket };
}

/** A link that opens the object for an hour. */
export async function signDownload(
  bucket: string,
  key: string,
): Promise<string> {
  const s = getStorage();
  const request = await sign(
    s,
    objectUrl(s, bucket, key),
    { method: "GET" },
    { expires: DOWNLOAD_LINK_SECONDS },
  );
  return browserUrl(s, request.url);
}

async function send(
  bucket: string,
  method: string,
  key: string,
): Promise<Response> {
  const s = getStorage();
  return s.fetch(
    await sign(s, objectUrl(s, bucket, key), { method }),
    timeout(),
  );
}

/** The object's size, or null when it isn't there. */
export async function objectSize(
  bucket: string,
  key: string,
): Promise<number | null> {
  const res = await send(bucket, "HEAD", key);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`R2 HEAD failed with ${res.status}.`);
  return Number(res.headers.get("content-length"));
}

/** The object's first bytes (a file's header), or null when it isn't there. */
export async function readObjectStart(
  bucket: string,
  key: string,
  bytes: number,
): Promise<Uint8Array | null> {
  const s = getStorage();
  const res = await s.fetch(
    await sign(s, objectUrl(s, bucket, key), {
      method: "GET",
      headers: { range: `bytes=0-${bytes - 1}` },
    }),
    timeout(),
  );
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`R2 GET failed with ${res.status}.`);
  // A store that ignores Range sends the whole object; keep the start.
  return new Uint8Array(await res.arrayBuffer()).slice(0, bytes);
}

/** Puts an object in the bucket, replacing any at that key. */
export async function putObject(
  key: string,
  body: Uint8Array,
  contentType: string,
): Promise<{ bucket: string }> {
  const s = getStorage();
  const res = await s.fetch(
    await sign(s, objectUrl(s, s.bucket, key), {
      method: "PUT",
      headers: {
        "content-type": contentType,
        "content-length": String(body.length),
      },
      body: new Uint8Array(body),
    }),
    timeout(),
  );
  if (!res.ok) throw new Error(`R2 PUT failed with ${res.status}.`);
  return { bucket: s.bucket };
}

/** The object's bytes, or null when it isn't there. */
export async function getObject(
  bucket: string,
  key: string,
): Promise<Uint8Array | null> {
  return (await getFile(bucket, key))?.bytes ?? null;
}

/** The object's bytes and its type, or null when it isn't there. */
export async function getFile(
  bucket: string,
  key: string,
): Promise<{ bytes: Uint8Array; type: string | null } | null> {
  const res = await send(bucket, "GET", key);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`R2 GET failed with ${res.status}.`);
  return {
    bytes: new Uint8Array(await res.arrayBuffer()),
    type: res.headers.get("content-type"),
  };
}

/** Deletes the object. Deleting one that's already gone succeeds. */
export async function deleteObject(bucket: string, key: string): Promise<void> {
  const res = await send(bucket, "DELETE", key);
  if (!res.ok && res.status !== 404) {
    throw new Error(`R2 DELETE failed with ${res.status}.`);
  }
}

const xmlText = (s: string) =>
  s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** Every key in the bucket, a page of ListObjectsV2 at a time. */
export async function listKeys(): Promise<{ bucket: string; keys: string[] }> {
  const s = getStorage();
  const keys: string[] = [];
  let token: string | null = null;
  do {
    const url = new URL(`${s.endpoint}/${s.bucket}`);
    url.searchParams.set("list-type", "2");
    if (token) url.searchParams.set("continuation-token", token);
    const res = await s.fetch(await sign(s, url, { method: "GET" }), timeout());
    if (!res.ok) throw new Error(`R2 list failed with ${res.status}.`);
    const xml = await res.text();
    for (const m of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) {
      keys.push(xmlText(m[1]));
    }
    const next = xml.match(
      /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/,
    );
    token =
      /<IsTruncated>true<\/IsTruncated>/.test(xml) && next
        ? xmlText(next[1])
        : null;
  } while (token);
  return { bucket: s.bucket, keys };
}
