import { createHash } from "node:crypto";
import { AwsV4Signer } from "aws4fetch";
import { and, asc, eq, gt, like, lte, sql } from "drizzle-orm";
import { now } from "../clock.ts";
import errors from "./answers/r2/errors.json";
import { loseAnswer, neverAnswer } from "./failures.ts";
import { isMadeUp } from "./on.ts";
import { kept, type Store } from "./store.ts";

// The mock R2: HQ's bucket, with the files in the database. It checks a
// request's signature the way R2 does, and the rules for browsers (CORS) as if
// they listed HQ's own addresses. Cloudflare doesn't say everything, so these
// are guesses: that deleting what isn't there succeeds, as at Amazon, that a
// request without a signature is told its key is missing, and that an upload
// from an address that isn't listed never reaches the bucket.

type Env = Record<string, string | undefined>;

const KIND = "r2";
const SECOND_MS = 1000;
const LONGEST_LINK_S = 7 * 24 * 60 * 60;
/** How long after its upload was cut off a file still turns up. */
const LATE_MS = 60 * SECOND_MS;
/** HQ keeps files for years, so nothing lets go of one but HQ. */
const KEPT_DAYS = 100 * 365;
const PAGE = 1000;
const SMALL_PAGE = 2;

type Saved = { type: string; size: number; /** As base64. */ body: string };

export type MadeUpFile = {
  bucket: string;
  key: string;
  type: string;
  size: number;
  at: Date;
};

type Code = keyof typeof errors;

const xml = (status: number, body: string) =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?>\n${body}`, {
    status,
    headers: { "content-type": "application/xml" },
  });
const refuse = (code: Code) =>
  xml(
    errors[code].status,
    `<Error>\n  <Code>${code}</Code>\n  <Message>${errors[code].message}</Message>\n</Error>`,
  );
const escaped = (words: string) =>
  words
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

export function createR2(store: Store, env: Env) {
  const address = `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/`;
  /** HQ's own addresses, which its bucket lists for browsers. */
  const listed = (origin: string) =>
    [env.BETTER_AUTH_URL, ...(env.BETTER_AUTH_TRUSTED_ORIGINS ?? "").split(",")]
      .flatMap((one) =>
        one && URL.canParse(one.trim()) ? [new URL(one.trim()).origin] : [],
      )
      .includes(origin);

  async function answer(request: Request): Promise<Response> {
    const origin = request.headers.get("origin");
    const isListed =
      !origin ||
      (listed(origin) &&
        !(await store.takeFailure(KIND, ["address-not-listed"])));
    // The browser asks first, and is told no.
    if (!isListed && request.method !== "GET") return refuse("AccessDenied");
    const response = await bucket(request);
    // An expired link is refused without the headers a browser needs.
    if (origin && isListed && !(await isExpired(response)))
      response.headers.set("access-control-allow-origin", origin);
    return response;
  }

  async function bucket(request: Request): Promise<Response> {
    const { method } = request;
    const url = new URL(request.url);
    const [, name = "", key = ""] = /^\/([^/]*)\/?(.*)$/.exec(
      decodeURIComponent(url.pathname),
    )!;
    const isUpload = method === "PUT";
    const isList = method === "GET" && key === "";
    const isLink = url.searchParams.has("X-Amz-Signature");
    if (
      (!isList && key === "") ||
      !["GET", "HEAD", "PUT", "DELETE"].includes(method)
    )
      throw new Error(
        `The mock R2 doesn't know ${method} ${url.pathname}. Teach it what Cloudflare's documentation says.`,
      );

    const refused = await wrongSignature(request, url);
    if (refused) return refuse(refused);
    const failure = await store.takeFailure(KIND, [
      "key-refused",
      "not-allowed",
      "signature-refused",
      "bucket-missing",
      "too-many",
      "down",
      "unavailable",
      "slow",
      "answer-lost",
      ...(isLink ? (["link-expired"] as const) : []),
      ...(isUpload ? (["cut-off", "arrives-late"] as const) : []),
      ...(isList ? (["list-in-pages"] as const) : []),
    ]);
    switch (failure) {
      case "key-refused":
        return refuse("Unauthorized");
      case "not-allowed":
        return refuse("AccessDenied");
      case "signature-refused":
        return refuse("SignatureDoesNotMatch");
      case "link-expired":
        return refuse("ExpiredRequest");
      case "bucket-missing":
        return refuse("NoSuchBucket");
      case "cut-off":
        return refuse("IncompleteBody");
      case "too-many":
        return refuse("TooManyRequests");
      case "down":
        return refuse("InternalError");
      case "unavailable":
        return refuse("ServiceUnavailable");
      case "slow":
        return neverAnswer(request);
    }
    if (name !== env.R2_BUCKET) return refuse("NoSuchBucket");
    if (isList)
      return list(
        name,
        url.searchParams,
        failure === "list-in-pages" ? SMALL_PAGE : PAGE,
      );
    const response = isUpload
      ? await put(name, key, request, failure === "arrives-late")
      : method === "DELETE"
        ? await remove(name, key)
        : await get(name, key, request);
    return failure === "answer-lost" ? loseAnswer() : response;
  }

  /**
   * Signs the request again as HQ did, with what it says it signed. One that
   * changed since, or was signed with another key, comes out different.
   */
  async function wrongSignature(
    request: Request,
    url: URL,
  ): Promise<Code | null> {
    const link = url.searchParams;
    const isLink = link.has("X-Amz-Signature");
    const { headers } = request;
    const [, credential = "", names = "", signature = ""] = isLink
      ? [
          "",
          link.get("X-Amz-Credential") ?? "",
          link.get("X-Amz-SignedHeaders") ?? "",
          link.get("X-Amz-Signature") ?? "",
        ]
      : (/^AWS4-HMAC-SHA256 Credential=([^,]+), SignedHeaders=([^,]+), Signature=(\w+)$/.exec(
          headers.get("authorization") ?? "",
        ) ?? []);
    if (!env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !credential)
      return "Unauthorized";
    if (credential.split("/")[0] !== env.R2_ACCESS_KEY_ID)
      return "Unauthorized";
    const datetime =
      (isLink ? link.get("X-Amz-Date") : headers.get("x-amz-date")) ?? "";
    if (isLink) {
      const seconds = Number(link.get("X-Amz-Expires"));
      const made = Date.parse(
        datetime.replace(
          /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/,
          "$1-$2-$3T$4:$5:$6Z",
        ),
      );
      if (!(seconds >= 1 && seconds <= LONGEST_LINK_S))
        return "SignatureDoesNotMatch";
      if (now().getTime() >= made + seconds * SECOND_MS)
        return "ExpiredRequest";
    }
    link.delete("X-Amz-Signature");
    const signed = names
      .split(";")
      .filter((name) => name !== "host")
      .map((name): [string, string] => [name, headers.get(name) ?? ""]);
    const again = await new AwsV4Signer({
      method: request.method,
      url: url.href,
      headers: signed,
      accessKeyId: env.R2_ACCESS_KEY_ID,
      secretAccessKey: env.R2_SECRET_ACCESS_KEY,
      service: "s3",
      region: "auto",
      signQuery: isLink,
      allHeaders: true,
      datetime,
    }).signature();
    return again === signature ? null : "SignatureDoesNotMatch";
  }

  async function put(
    bucket: string,
    key: string,
    request: Request,
    isLate: boolean,
  ): Promise<Response> {
    const length = request.headers.get("content-length");
    if (length === null) return refuse("MissingContentLength");
    const body = Buffer.from(await request.arrayBuffer());
    if (body.length !== Number(length)) return refuse("IncompleteBody");
    const at = now();
    const before = await find(bucket, key);
    if (before && at.getTime() - before.at.getTime() < SECOND_MS)
      return refuse("TooManyRequests");
    const saved: Saved = {
      type: request.headers.get("content-type") ?? "application/octet-stream",
      size: body.length,
      body: body.toString("base64"),
    };
    await store.keep(
      KIND,
      `${bucket}/${key}`,
      isLate ? new Date(at.getTime() + LATE_MS) : at,
      saved,
      KEPT_DAYS,
    );
    if (isLate) return refuse("IncompleteBody");
    return new Response(null, { status: 200, headers: { etag: tag(body) } });
  }

  async function get(
    bucket: string,
    key: string,
    request: Request,
  ): Promise<Response> {
    const isHead = request.method === "HEAD";
    const file = await find(bucket, key);
    if (!file)
      return isHead ? new Response(null, { status: 404 }) : refuse("NoSuchKey");
    const whole = Buffer.from(file.data.body, "base64");
    const headers = {
      "content-type": file.data.type,
      "last-modified": file.at.toUTCString(),
      "accept-ranges": "bytes",
      etag: tag(whole),
    };
    const range = /^bytes=(\d+)-(\d*)$/.exec(
      request.headers.get("range") ?? "",
    );
    if (range && !isHead) {
      const from = Number(range[1]);
      if (from >= whole.length) return refuse("InvalidRange");
      const part = whole.subarray(
        from,
        range[2] === "" ? undefined : Number(range[2]) + 1,
      );
      return new Response(new Uint8Array(part), {
        status: 206,
        headers: {
          ...headers,
          "content-length": String(part.length),
          "content-range": `bytes ${from}-${from + part.length - 1}/${whole.length}`,
        },
      });
    }
    return new Response(isHead ? null : new Uint8Array(whole), {
      headers: { ...headers, "content-length": String(whole.length) },
    });
  }

  async function remove(bucket: string, key: string): Promise<Response> {
    const db = await store.tables();
    await db
      .delete(kept)
      .where(and(eq(kept.kind, KIND), eq(kept.id, `${bucket}/${key}`)));
    return new Response(null, { status: 204 });
  }

  async function list(
    bucket: string,
    asked: URLSearchParams,
    size: number,
  ): Promise<Response> {
    for (const name of asked.keys())
      if (!["list-type", "continuation-token"].includes(name))
        throw new Error(
          `The mock R2 doesn't know the list's "${name}". Teach it what Cloudflare's documentation says.`,
        );
    const token = asked.get("continuation-token");
    const after = token && Buffer.from(token, "base64url").toString();
    const rows = await everyFile(after ?? "", size + 1);
    const shown = rows.slice(0, size);
    const next =
      rows.length > size &&
      Buffer.from(`${bucket}/${shown.at(-1)!.key}`).toString("base64url");
    return xml(
      200,
      [
        "<ListBucketResult>",
        `  <Name>${escaped(bucket)}</Name>`,
        `  <KeyCount>${shown.length}</KeyCount>`,
        `  <MaxKeys>${size}</MaxKeys>`,
        `  <IsTruncated>${next !== false}</IsTruncated>`,
        ...shown.map(
          (file) =>
            `  <Contents><Key>${escaped(file.key)}</Key><LastModified>${file.at.toISOString()}</LastModified><Size>${file.size}</Size></Contents>`,
        ),
        ...(next
          ? [`  <NextContinuationToken>${next}</NextContinuationToken>`]
          : []),
        "</ListBucketResult>",
      ].join("\n"),
    );
  }

  async function find(bucket: string, key: string) {
    const db = await store.tables();
    const [row] = await db
      .select({ at: kept.at, data: kept.data })
      .from(kept)
      .where(
        and(
          eq(kept.kind, KIND),
          eq(kept.id, `${bucket}/${key}`),
          lte(kept.at, now()),
        ),
      );
    return row && { at: row.at, data: row.data as Saved };
  }

  /** The bucket's files in the order of their names, without what's in them. */
  async function everyFile(after: string, most: number): Promise<MadeUpFile[]> {
    const db = await store.tables();
    // As R2 sorts them, whatever the database's own order is.
    const id = sql`${kept.id} collate "C"`;
    const rows = await db
      .select({
        id: kept.id,
        at: kept.at,
        type: sql<string>`${kept.data}->>'type'`,
        size: sql<number>`(${kept.data}->>'size')::int`,
      })
      .from(kept)
      .where(
        and(
          eq(kept.kind, KIND),
          like(kept.id, `${env.R2_BUCKET}/%`),
          lte(kept.at, now()),
          gt(id, after),
        ),
      )
      .orderBy(asc(id))
      .limit(most);
    return rows.map(({ id, ...file }) => {
      const slash = id.indexOf("/");
      return { bucket: id.slice(0, slash), key: id.slice(slash + 1), ...file };
    });
  }

  return {
    answer,
    /** Whether an address is in HQ's account here. */
    has: (url: string) => url.startsWith(address),
    /** Whether HQ keeps its files here, and not in a real bucket. */
    isUsed: isMadeUp(env.R2_SECRET_ACCESS_KEY ?? ""),
    files: () => everyFile("", PAGE),

    /** A file's bytes, or null when it isn't there. */
    async read(key: string): Promise<Uint8Array | null> {
      const file = await find(env.R2_BUCKET ?? "", key);
      return file
        ? new Uint8Array(Buffer.from(file.data.body, "base64"))
        : null;
    },
  };
}

const tag = (body: Uint8Array) =>
  `"${createHash("md5").update(body).digest("hex")}"`;

const isExpired = async (response: Response) =>
  response.status === errors.ExpiredRequest.status &&
  (await response.clone().text()).includes("<Code>ExpiredRequest</Code>");
