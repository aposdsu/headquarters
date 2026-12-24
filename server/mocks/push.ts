import {
  createDecipheriv,
  createECDH,
  createHash,
  createPublicKey,
  hkdfSync,
  randomBytes,
  randomUUID,
  verify,
} from "node:crypto";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { subscribePush } from "../actions/push.ts";
import { now } from "../clock.ts";
import { members } from "../db/schema.ts";
import badToken from "./answers/web-push/apple-bad-jwt-token.json";
import badTtl from "./answers/web-push/apple-bad-ttl.json";
import tooLarge from "./answers/web-push/apple-payload-too-large.json";
import tooMany from "./answers/web-push/apple-too-many-requests.json";
import otherKey from "./answers/web-push/apple-vapid-pk-hash-mismatch.json";
import mozillaError from "./answers/web-push/mozilla-error.json";
import { FAILURES, loseAnswer, neverAnswer } from "./failures.ts";
import { keepIn, kept, type Store } from "./store.ts";

// The mock push services, one for each browser maker. A device is an address at
// one of them and a pair of keys, both made up here, so a push can be opened and
// read as its owner would. The makers don't publish everything, so these are
// guesses: the status that goes with each of Apple's reasons, everything about
// Microsoft's service, that Google answers as the bare standard does, that
// Mozilla's limit counts the encrypted message, what Mozilla says to a wrong
// urgency, and how long each asks to wait.

type Env = Record<string, string | undefined>;

const KIND = "push";
const DEVICE = "push-device";
const TOKEN = "push-token";

const MAKERS = {
  Apple: {
    host: /\.push\.apple\.com$/,
    address: (id: string) => `https://web.push.apple.com/${id}`,
  },
  Google: {
    host: /^fcm\.googleapis\.com$/,
    address: (id: string) => `https://fcm.googleapis.com/fcm/send/${id}`,
  },
  Mozilla: {
    host: /\.push\.services\.mozilla\.com$/,
    address: (id: string) =>
      `https://updates.push.services.mozilla.com/wpush/v2/${id}`,
  },
  Microsoft: {
    host: /\.notify\.windows\.com$/,
    address: (id: string) => `https://made-up.notify.windows.com/w/${id}`,
  },
} as const;
type Maker = keyof typeof MAKERS;
const EVERY_MAKER = Object.keys(MAKERS) as Maker[];

const makerOf = (url: string) => {
  const { hostname } = new URL(url);
  return EVERY_MAKER.find((maker) => MAKERS[maker].host.test(hostname));
};
export const isPushAddress = (url: string) => makerOf(url) !== undefined;

const HOUR_MS = 60 * 60 * 1000;
const DAY_S = 24 * 60 * 60;
/** Apple keeps none longer. */
const LONGEST_TTL_S = 30 * DAY_S;
const MOST_BYTES = 4_096;
const MOST_BYTES_MOZILLA = 4_028;
const WAIT_S = 60;
/** A device lasts longer than a push, or HQ would forget one that still works. */
const DEVICE_DAYS = 365;

type DeviceState = "on" | "off" | "gone";
type Device = {
  maker: Maker;
  /** The device's own half of the keys HQ encrypts with. */
  privateKey: string;
  auth: string;
  /** Whose pushes it takes: the key it subscribed with. */
  publicKey: string;
  state: DeviceState;
};
type PushState = "shown" | "waiting" | "replaced" | "ran-out";
type Saved = {
  endpoint: string;
  maker: Maker;
  /** What the device shows, or null when its keys don't open the message. */
  message: { title: string; body: string; url: string; tag: string } | null;
  urgency: string;
  ttl: number;
  topic: string | null;
  state: PushState;
};

type MadeUpPush = {
  id: string;
  endpoint: string;
  maker: Maker;
  title: string;
  text: string;
  /** Where a tap goes. */
  address: string;
  tag: string;
  urgency: string;
  ttl: number;
  topic: string | null;
  state: PushState;
  at: Date;
};

/** A refusal in each maker's own words: Apple's reason, or Mozilla's number. */
type Refusal = {
  status: number;
  apple?: { reason: string };
  mozilla: [errno: number, message: string, status?: number];
};
const because = (reason: string) => ({ ...badTtl, reason });
const REFUSALS = {
  badHeader: {
    status: 400,
    apple: because("BadWebPushRequest"),
    mozilla: [111, "Missing Required Header"],
  },
  noTtl: {
    status: 400,
    apple: badTtl,
    mozilla: [111, "Missing Required Header"],
  },
  badTtl: {
    status: 400,
    apple: badTtl,
    mozilla: [112, "Invalid TTL header value"],
  },
  badUrgency: {
    status: 400,
    apple: because("BadUrgency"),
    mozilla: [111, "Missing Required Header"],
  },
  badTopic: {
    status: 400,
    apple: because("BadWebPushTopic"),
    mozilla: [113, "Invalid Topic header value"],
  },
  noToken: {
    status: 401,
    apple: badToken,
    mozilla: [109, "Invalid authentication"],
  },
  badToken: {
    status: 403,
    apple: badToken,
    mozilla: [109, "Invalid authentication", 401],
  },
  otherKey: {
    status: 403,
    apple: otherKey,
    mozilla: [109, "Invalid authentication"],
  },
  ranOut: { status: 404, mozilla: [103, mozillaError.message] },
  gone: { status: 410, mozilla: [106, "Invalid subscription"] },
  tooLarge: {
    status: 413,
    apple: tooLarge,
    mozilla: [104, "Data payload too large"],
  },
  tooMany: {
    status: 429,
    apple: tooMany,
    mozilla: [201, "Use exponential back-off for retries"],
  },
  down: { status: 500, mozilla: [999, "Unknown error"] },
  unavailable: {
    status: 503,
    mozilla: [201, "Use exponential back-off for retries"],
  },
} as const satisfies Record<string, Refusal>;

const TITLES: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: mozillaError.error,
  410: "Gone",
  413: "Payload Too Large",
  429: "Too Many Requests",
  500: "Internal Server Error",
  503: "Service Unavailable",
};

function refuse(maker: Maker, why: keyof typeof REFUSALS): Response {
  const { status, apple, mozilla }: Refusal = REFUSALS[why];
  const headers: Record<string, string> =
    status === 429 || status === 503 ? { "retry-after": String(WAIT_S) } : {};
  if (maker === "Apple" && apple)
    return Response.json(apple, { status, headers });
  if (maker === "Mozilla") {
    const [errno, message, code = status] = mozilla;
    return Response.json(
      { ...mozillaError, code, errno, error: TITLES[code], message },
      { status: code, headers },
    );
  }
  return new Response(null, { status, headers });
}

export function createPush(store: Store, env: Env) {
  async function answer(request: Request): Promise<Response> {
    const maker = makerOf(request.url)!;
    if (request.method !== "POST")
      throw new Error(
        `The mock push doesn't know ${request.method} at ${maker}'s service. Teach it what the push standard says.`,
      );
    const failure = await store.takeFailure(
      KIND,
      Object.keys(FAILURES.push) as (keyof typeof FAILURES.push)[],
    );
    switch (failure) {
      case "ran-out":
        return refuse(maker, "ranOut");
      case "gone":
        return refuse(maker, "gone");
      case "refused":
        return refuse(maker, "badHeader");
      case "token-refused":
        return refuse(maker, "badToken");
      case "other-key":
        return refuse(maker, "otherKey");
      case "too-large":
        return refuse(maker, "tooLarge");
      case "too-many":
        return refuse(maker, "tooMany");
      case "down":
        return refuse(maker, "down");
      case "unavailable":
        return refuse(maker, "unavailable");
      case "slow":
        return neverAnswer(request);
    }
    const taken = await take(maker, request);
    return failure === "answer-lost" && taken.ok ? loseAnswer() : taken;
  }

  /** What the push standard says to do with a push, and each maker's own rules. */
  async function take(maker: Maker, request: Request): Promise<Response> {
    const { url: endpoint, headers } = request;
    const body = Buffer.from(await request.arrayBuffer());
    const device = await deviceAt(endpoint);
    if (!device || device.state === "gone") return refuse(maker, "gone");

    const [, token, publicKey] =
      /^vapid t=([^,\s]+),\s*k=([\w-]+)$/.exec(
        headers.get("authorization") ?? "",
      ) ?? [];
    if (!token || !publicKey) return refuse(maker, "noToken");
    if (!isSigned(token, publicKey, new URL(endpoint).origin))
      return refuse(maker, "badToken");
    if (publicKey !== device.publicKey) return refuse(maker, "otherKey");
    await store.keep(TOKEN, `${endpoint} ${digest(token)}`, now(), {}, 1);

    const ttl = headers.get("ttl");
    if (ttl === null) return refuse(maker, "noTtl");
    // The standard allows zero, for a push that's shown now or never.
    if (!/^\d+$/.test(ttl) || (maker === "Apple" && Number(ttl) === 0))
      return refuse(maker, "badTtl");
    const urgency = headers.get("urgency") ?? "normal";
    if (!["very-low", "low", "normal", "high"].includes(urgency))
      return refuse(maker, "badUrgency");
    const topic = headers.get("topic");
    if (topic !== null && !/^[\w-]{1,32}$/.test(topic))
      return refuse(maker, "badTopic");
    if (body.length > 0 && headers.get("content-encoding") !== "aes128gcm")
      return refuse(maker, "badHeader");
    if (body.length > (maker === "Mozilla" ? MOST_BYTES_MOZILLA : MOST_BYTES))
      return refuse(maker, "tooLarge");

    const id = randomUUID();
    const saved: Saved = {
      endpoint,
      maker,
      message: open(body, device),
      urgency,
      ttl: Math.min(Number(ttl), LONGEST_TTL_S),
      topic,
      state: device.state === "on" ? "shown" : "waiting",
    };
    await store.alone(async (tx) => {
      if (topic !== null && saved.state === "waiting")
        await tx
          .update(kept)
          .set({ data: sql`${kept.data} || '{"state":"replaced"}'` })
          .where(
            and(
              waitingAt(endpoint),
              sql`${kept.data}->>'topic' = ${topic}`,
              sql`not ${ranOut()}`,
            ),
          );
      await keepIn(tx, KIND, id, now(), saved);
    });
    return new Response(null, {
      status: 201,
      headers: {
        location: `${new URL(endpoint).origin}/message/${id}`,
        ...(maker === "Apple" && { "apns-id": id.toUpperCase() }),
      },
    });
  }

  const waitingAt = (endpoint: string) =>
    and(
      eq(kept.kind, KIND),
      sql`${kept.data}->>'endpoint' = ${endpoint}`,
      sql`${kept.data}->>'state' = 'waiting'`,
    );
  /** Whether its time to live has ended by now. */
  const ranOut = () =>
    sql`${kept.at} + (${kept.data}->>'ttl')::int * interval '1 second' <= ${now().toISOString()}::timestamptz`;

  async function deviceAt(endpoint: string): Promise<Device | null> {
    const db = await store.tables();
    const [row] = await db
      .select({ data: kept.data })
      .from(kept)
      .where(and(eq(kept.kind, DEVICE), eq(kept.id, endpoint)));
    return (row?.data as Device | undefined) ?? null;
  }

  async function makeDevice(
    maker: Maker,
    publicKey = env.VAPID_PUBLIC_KEY ?? "",
  ) {
    const own = createECDH("prime256v1");
    const p256dh = own.generateKeys("base64url");
    const auth = randomBytes(16).toString("base64url");
    const endpoint = MAKERS[maker].address(
      `made-up-${randomBytes(12).toString("hex")}`,
    );
    const device: Device = {
      maker,
      privateKey: own.getPrivateKey("base64url"),
      auth,
      publicKey,
      state: "on",
    };
    await store.keep(DEVICE, endpoint, now(), device, DEVICE_DAYS);
    return { endpoint, keys: { p256dh, auth }, publicKey };
  }

  return {
    answer,
    makers: EVERY_MAKER,

    /** A browser that said yes to push, whose address HQ hasn't been given. */
    makeDevice,

    /** Turns push on for a member, as their browser does when they press the button. */
    async turnOn({ email, maker }: { email: string; maker: Maker }) {
      const db = await store.tables();
      const [member] = await db
        .select({ id: members.id })
        .from(members)
        .where(eq(sql`lower(${members.email})`, email.trim().toLowerCase()));
      if (!member) throw new Error("There's no such member.");
      const { endpoint, keys, publicKey } = await makeDevice(maker);
      const result = await subscribePush(
        db,
        { memberId: member.id },
        { endpoint, keys, publicKey },
      );
      if (!result.ok)
        throw new Error("HQ didn't turn push on for this member.");
      return { endpoint };
    },

    /** The device is reachable again, is off, or its owner removed push there. */
    async change(endpoint: string, state: DeviceState): Promise<void> {
      await store.alone(async (tx) => {
        const changed = await tx
          .update(kept)
          .set({
            data: sql`${kept.data} || ${JSON.stringify({ state })}::jsonb`,
          })
          .where(and(eq(kept.kind, DEVICE), eq(kept.id, endpoint)))
          .returning({ id: kept.id });
        if (changed.length === 0) throw new Error("There's no such device.");
        if (state !== "on") return;
        await tx
          .update(kept)
          .set({
            data: sql`${kept.data} || jsonb_build_object('state', case when ${ranOut()} then 'ran-out' else 'shown' end)`,
          })
          .where(waitingAt(endpoint));
      });
    },

    /** Every device, with how many of HQ's signed tokens it saw in the last hour. */
    async devices() {
      const db = await store.tables();
      const rows = await db
        .select()
        .from(kept)
        .where(eq(kept.kind, DEVICE))
        .orderBy(desc(kept.at), desc(kept.id));
      const since = new Date(now().getTime() - HOUR_MS);
      const seen = await db
        .select({ id: kept.id })
        .from(kept)
        .where(and(eq(kept.kind, TOKEN), gte(kept.at, since)));
      return rows.map((row) => {
        const { maker, state } = row.data as Device;
        return {
          endpoint: row.id,
          maker,
          state,
          tokens: seen.filter(({ id }) => id.startsWith(`${row.id} `)).length,
        };
      });
    },

    /** The last pushes HQ sent, the newest first, as their devices show them. */
    async pushes(): Promise<MadeUpPush[]> {
      const db = await store.tables();
      const rows = await db
        .select({
          id: kept.id,
          at: kept.at,
          data: kept.data,
          ranOut: sql<boolean>`${ranOut()}`,
        })
        .from(kept)
        .where(eq(kept.kind, KIND))
        .orderBy(desc(kept.at), desc(kept.id))
        .limit(100);
      return rows.map(({ id, at, data, ranOut }) => {
        const { message, ...push } = data as Saved;
        return {
          ...push,
          id,
          at,
          title: message?.title ?? "",
          text:
            message?.body ??
            "The device's keys don't open this one, so it shows nothing.",
          address: message?.url ?? "",
          tag: message?.tag ?? "",
          state: push.state === "waiting" && ranOut ? "ran-out" : push.state,
        };
      });
    },
  };
}

const digest = (words: string) =>
  createHash("sha256").update(words).digest("base64url");

/** Whether the token is signed by this key, for this service, and still good (RFC 8292). */
function isSigned(token: string, publicKey: string, origin: string): boolean {
  try {
    const [head = "", claims = "", signature = ""] = token.split(".");
    const point = Buffer.from(publicKey, "base64url");
    const key = createPublicKey({
      format: "jwk",
      key: {
        kty: "EC",
        crv: "P-256",
        x: point.subarray(1, 33).toString("base64url"),
        y: point.subarray(33, 65).toString("base64url"),
      },
    });
    const { aud, exp, sub } = JSON.parse(
      Buffer.from(claims, "base64url").toString(),
    ) as { aud?: unknown; exp?: unknown; sub?: unknown };
    const left = Number(exp) - now().getTime() / 1000;
    return (
      verify(
        "sha256",
        Buffer.from(`${head}.${claims}`),
        { key, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature, "base64url"),
      ) &&
      aud === origin &&
      left > 0 &&
      left <= DAY_S &&
      // The standard only recommends a contact. Apple wants one.
      /^(mailto:|https:)/.test(String(sub))
    );
  } catch {
    return false;
  }
}

/** Opens a message with the device's keys (RFC 8291), as its browser does. */
function open(body: Buffer, device: Device): Saved["message"] {
  try {
    const salt = body.subarray(0, 16);
    const keyLength = body[20]!;
    const sender = body.subarray(21, 21 + keyLength);
    const sealed = body.subarray(21 + keyLength);
    const own = createECDH("prime256v1");
    own.setPrivateKey(device.privateKey, "base64url");
    const derive = (key: Buffer, by: Buffer, about: Buffer, length: number) =>
      Buffer.from(hkdfSync("sha256", key, by, about, length));
    const secret = derive(
      own.computeSecret(sender),
      Buffer.from(device.auth, "base64url"),
      Buffer.concat([
        Buffer.from("WebPush: info\0"),
        own.getPublicKey(),
        sender,
      ]),
      32,
    );
    const key = derive(
      secret,
      salt,
      Buffer.from("Content-Encoding: aes128gcm\0"),
      16,
    );
    const nonce = derive(
      secret,
      salt,
      Buffer.from("Content-Encoding: nonce\0"),
      12,
    );
    const opener = createDecipheriv("aes-128-gcm", key, nonce);
    opener.setAuthTag(sealed.subarray(-16));
    const padded = Buffer.concat([
      opener.update(sealed.subarray(0, -16)),
      opener.final(),
    ]);
    // A 2 marks the end of the last record, and zeros may follow it.
    const words = padded.subarray(0, padded.lastIndexOf(2)).toString();
    const { title, body: text, url, tag } = JSON.parse(words);
    return { title, body: text, url, tag };
  } catch {
    return null;
  }
}
