// A fake Cloudflare R2 for the acceptance tests of ticket #36. It speaks the
// part of R2's S3 API that HQ uses and checks AWS Signature V4 the way R2
// does, so a signed link only works for exactly what was signed:
//   - presigned links (query string) and signed requests (Authorization header);
//   - PUT, GET, HEAD and DELETE on /<bucket>/<key>, and ListObjectsV2 on
//     /<bucket>?list-type=2 (paged, with continuation tokens).
// The signature covers the headers named in SignedHeaders, read from the
// request as it arrives: the real body length and the real Content-Type.
// A link signed without content-length and content-type therefore accepts any
// size and type, and a test that sends the wrong ones catches that. (aws4fetch
// leaves those two headers out unless it's told `allHeaders: true`.)
//
// Nothing here knows about HQ. Time comes from the `now` option, so tests move
// it with the same pinned clock HQ uses.
import { createHash, createHmac } from "node:crypto";

export type FakeR2Options = {
  bucket?: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  region?: string;
  now?: () => Date;
  /** Keys per ListObjectsV2 page; small values test paging. */
  pageSize?: number;
};

export type Storage = {
  /** Where the S3 API lives, e.g. "https://fake-account.r2.test". */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Region name to sign with. R2 accepts "auto". */
  region: string;
  /** Used for every request HQ makes to R2, instead of global fetch. */
  fetch: typeof fetch;
};

const sha256 = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) =>
  createHmac("sha256", key).update(data).digest();
const encode = (s: string) =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );

type StoredObject = { body: Uint8Array; contentType: string; at: Date };

export function createFakeR2(options: FakeR2Options = {}) {
  const bucket = options.bucket ?? "hq-test-private";
  const endpoint = options.endpoint ?? "https://fake-account.r2.test";
  const accessKeyId = options.accessKeyId ?? "FAKEACCESSKEY";
  const secretAccessKey = options.secretAccessKey ?? "fake-secret-key";
  const region = options.region ?? "auto";
  const clock = options.now ?? (() => new Date());
  const pageSize = options.pageSize ?? 1000;
  const objects = new Map<string, StoredObject>();
  /** Every request received, for tests that check what HQ did. */
  const log: { method: string; key: string | null; status: number }[] = [];

  const xml = (status: number, body: string) =>
    new Response(body, {
      status,
      headers: { "content-type": "application/xml" },
    });
  const denied = (why: string) =>
    xml(
      403,
      `<Error><Code>SignatureDoesNotMatch</Code><Message>${why}</Message></Error>`,
    );

  /** Returns a reason the request is refused, or null when it is allowed. */
  function authorise(
    req: Request,
    url: URL,
    bodyLength: number,
  ): string | null {
    const q = url.searchParams;
    const header = req.headers.get("authorization");
    let signedHeaders: string;
    let credential: string;
    let signature: string;
    let amzDate: string;
    let payloadHash: string;
    let expires = 0;
    if (q.has("X-Amz-Signature")) {
      if (q.get("X-Amz-Algorithm") !== "AWS4-HMAC-SHA256")
        return "Unsupported algorithm";
      credential = q.get("X-Amz-Credential") ?? "";
      signedHeaders = q.get("X-Amz-SignedHeaders") ?? "";
      signature = q.get("X-Amz-Signature") ?? "";
      amzDate = q.get("X-Amz-Date") ?? "";
      expires = Number(q.get("X-Amz-Expires"));
      if (!Number.isFinite(expires) || expires <= 0 || expires > 604800)
        return "Missing or invalid X-Amz-Expires";
      payloadHash = "UNSIGNED-PAYLOAD";
    } else if (header?.startsWith("AWS4-HMAC-SHA256 ")) {
      const parts = Object.fromEntries(
        header
          .slice("AWS4-HMAC-SHA256 ".length)
          .split(",")
          .map((p) =>
            p
              .trim()
              .split(/=([\s\S]*)/)
              .slice(0, 2),
          ),
      );
      credential = parts.Credential ?? "";
      signedHeaders = parts.SignedHeaders ?? "";
      signature = parts.Signature ?? "";
      amzDate = req.headers.get("x-amz-date") ?? "";
      payloadHash =
        req.headers.get("x-amz-content-sha256") ?? sha256(new Uint8Array());
    } else {
      return "Request is not signed";
    }

    const [keyId, date, credRegion, service, terminator] =
      credential.split("/");
    if (keyId !== accessKeyId) return "Unknown access key";
    if (service !== "s3" || terminator !== "aws4_request")
      return "Bad credential scope";
    if (!/^\d{8}T\d{6}Z$/.test(amzDate) || !amzDate.startsWith(date))
      return "Bad X-Amz-Date";

    const signedAt = Date.parse(
      amzDate.replace(
        /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/,
        "$1-$2-$3T$4:$5:$6Z",
      ),
    );
    const nowMs = clock().getTime();
    if (expires && nowMs > signedAt + expires * 1000)
      return "Request has expired";
    if (nowMs < signedAt - 15 * 60 * 1000)
      return "Request is dated in the future";

    const names = signedHeaders.split(";").filter(Boolean).sort();
    const canonicalHeaders = names
      .map((name) => {
        let value: string | null;
        if (name === "host") value = url.host;
        else if (name === "content-length") value = String(bodyLength);
        else value = req.headers.get(name);
        return `${name}:${(value ?? "").trim().replace(/\s+/g, " ")}\n`;
      })
      .join("");
    const canonicalQuery = [...q.entries()]
      .filter(([k]) => k !== "X-Amz-Signature")
      .map(([k, v]) => [encode(k), encode(v)] as const)
      .sort(([a, av], [b, bv]) =>
        a === b ? (av < bv ? -1 : 1) : a < b ? -1 : 1,
      )
      .map(([k, v]) => `${k}=${v}`)
      .join("&");
    const canonicalRequest = [
      req.method,
      url.pathname,
      canonicalQuery,
      canonicalHeaders,
      names.join(";"),
      payloadHash,
    ].join("\n");
    const scope = `${date}/${credRegion}/s3/aws4_request`;
    const toSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      scope,
      sha256(canonicalRequest),
    ].join("\n");
    const signingKey = [credRegion, "s3", "aws4_request"].reduce(
      (k, part) => hmac(k, part),
      hmac("AWS4" + secretAccessKey, date),
    );
    const expected = createHmac("sha256", signingKey)
      .update(toSign)
      .digest("hex");
    return expected === signature
      ? null
      : "The request signature we calculated does not match the signature you provided";
  }

  async function handle(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const req = new Request(input, init);
    const url = new URL(req.url);
    const body = new Uint8Array(await req.arrayBuffer());
    const prefix = `/${bucket}`;
    const record = (key: string | null, res: Response) => {
      log.push({ method: req.method, key, status: res.status });
      return res;
    };
    if (url.origin !== new URL(endpoint).origin) {
      return record(null, xml(404, "<Error><Code>NoSuchHost</Code></Error>"));
    }
    if (url.pathname !== prefix && !url.pathname.startsWith(prefix + "/")) {
      return record(null, xml(404, "<Error><Code>NoSuchBucket</Code></Error>"));
    }
    const key =
      url.pathname === prefix
        ? null
        : decodeURIComponent(url.pathname.slice(prefix.length + 1));

    const why = authorise(req, url, body.length);
    if (why) return record(key, denied(why));

    if (key === null) {
      if (req.method !== "GET" || url.searchParams.get("list-type") !== "2")
        return record(
          key,
          xml(405, "<Error><Code>MethodNotAllowed</Code></Error>"),
        );
      const all = [...objects.keys()].sort();
      const after = url.searchParams.get("continuation-token");
      const start = after ? all.findIndex((k) => k > after) : 0;
      const page = start < 0 ? [] : all.slice(start, start + pageSize);
      const truncated = start >= 0 && start + pageSize < all.length;
      const contents = page
        .map((k) => {
          const o = objects.get(k)!;
          return `<Contents><Key>${k}</Key><LastModified>${o.at.toISOString()}</LastModified><Size>${o.body.length}</Size></Contents>`;
        })
        .join("");
      return record(
        key,
        xml(
          200,
          `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${bucket}</Name><KeyCount>${page.length}</KeyCount><IsTruncated>${truncated}</IsTruncated>${
            truncated
              ? `<NextContinuationToken>${page[page.length - 1]}</NextContinuationToken>`
              : ""
          }${contents}</ListBucketResult>`,
        ),
      );
    }

    switch (req.method) {
      case "PUT":
        objects.set(key, {
          body,
          contentType: req.headers.get("content-type") ?? "",
          at: clock(),
        });
        return record(
          key,
          new Response(null, {
            status: 200,
            headers: { etag: `"${sha256(body)}"` },
          }),
        );
      case "GET":
      case "HEAD": {
        const o = objects.get(key);
        if (!o)
          return record(key, xml(404, "<Error><Code>NoSuchKey</Code></Error>"));
        return record(
          key,
          new Response(req.method === "HEAD" ? null : o.body.slice(), {
            status: 200,
            headers: {
              "content-type": o.contentType,
              "content-length": String(o.body.length),
            },
          }),
        );
      }
      case "DELETE":
        objects.delete(key);
        return record(key, new Response(null, { status: 204 }));
      default:
        return record(
          key,
          xml(405, "<Error><Code>MethodNotAllowed</Code></Error>"),
        );
    }
  }

  const storage: Storage = {
    endpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    region,
    fetch: handle as typeof fetch,
  };

  return {
    storage,
    /** For tests: put an object that HQ knows nothing about. */
    put(
      key: string,
      body: Uint8Array | string,
      contentType = "application/octet-stream",
    ) {
      objects.set(key, {
        body: typeof body === "string" ? new TextEncoder().encode(body) : body,
        contentType,
        at: clock(),
      });
    },
    has: (key: string) => objects.has(key),
    keys: () => [...objects.keys()].sort(),
    read: (key: string) => objects.get(key)?.body,
    log,
  };
}
