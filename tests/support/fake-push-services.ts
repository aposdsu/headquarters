import { createECDH, createPublicKey, randomBytes, verify } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import https from "node:https";
import path from "node:path";
import { vi } from "vitest";

// Stand-ins for the push services browsers use, answering as their makers and
// the standards (RFC 8030 and 8292) say they do. A device is an address at one
// of them and a pair of keys, and it remembers which public key it subscribed
// with. The answers are in service-answers/web-push: Mozilla's is its own
// published example. Apple publishes its reasons but no example, nor which
// status comes with each, so those files and statuses are built from its list
// and the standard, to be replaced by a real answer once there is one.

export const APPLE = "web.push.apple.com";
export const GOOGLE = "fcm.googleapis.com";
export const MOZILLA = "updates.push.services.mozilla.com";

const file = (name: string): string =>
  readFileSync(
    path.join(import.meta.dirname, "service-answers/web-push", `${name}.json`),
    "utf8",
  );

export type Answer = {
  status: number;
  body?: string;
  /** In lower case, as Node gives them. */
  headers?: Record<string, string>;
};
export const ANSWERS = {
  badTtl: { status: 400, body: file("apple-bad-ttl") },
  badToken: { status: 403, body: file("apple-bad-jwt-token") },
  otherKey: { status: 403, body: file("apple-vapid-pk-hash-mismatch") },
  tooLarge: { status: 413, body: file("apple-payload-too-large") },
  tooMany: { status: 429, body: file("apple-too-many-requests") },
  mozillaRanOut: { status: 404, body: file("mozilla-error") },
} satisfies Record<string, Answer>;

export type Push = {
  service: string;
  path: string;
  /** The signed token it came with, and what it says. */
  token: string;
  claims: { aud: string; exp: number; sub: string };
  ttl: number;
};

/** A device's own keys, as its browser gives them to the app. */
export function deviceKeys() {
  const browser = createECDH("prime256v1");
  browser.generateKeys();
  return {
    p256dh: browser.getPublicKey("base64url"),
    auth: randomBytes(16).toString("base64url"),
  };
}

/** Whether the token was signed with the private half of this public key. */
function signedWith(token: string, publicKey: string) {
  const [header, claims, signature] = token.split(".") as [
    string,
    string,
    string,
  ];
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
  return verify(
    "sha256",
    Buffer.from(`${header}.${claims}`),
    { key, dsaEncoding: "ieee-p1363" },
    Buffer.from(signature, "base64url"),
  );
}

/** Answers every push the app sends until the mocks are restored. */
export function fakePushServices() {
  /** Every request, in order, whatever the answer. */
  const asked: Push[] = [];
  /** What the services took. */
  const taken: Push[] = [];
  /** The key each device subscribed with, by its path. */
  const subscribedWith = new Map<string, string>();
  /** What a path, or a whole service, answers instead of the usual. */
  const answers = new Map<string, Answer>();

  function answer(push: Push, publicKey: string): Answer {
    const instead = answers.get(push.path) ?? answers.get(push.service);
    if (instead) return instead;
    const apple = push.service === APPLE;
    if (apple && !(push.ttl > 0)) return ANSWERS.badTtl;
    if (!signedWith(push.token, publicKey)) {
      return apple ? ANSWERS.badToken : { status: 403 };
    }
    if (subscribedWith.get(push.path) !== publicKey) {
      return apple ? ANSWERS.otherKey : { status: 403 };
    }
    taken.push(push);
    return { status: 201 };
  }

  vi.spyOn(https, "request").mockImplementation(((
    options: https.RequestOptions,
    answered: (response: unknown) => void,
  ) => {
    const headers = options.headers as Record<string, string | number>;
    const [, token, publicKey] = /^vapid t=([^,]+), k=(.+)$/.exec(
      String(headers.Authorization),
    ) as unknown as [string, string, string];
    const push: Push = {
      service: options.hostname!,
      path: options.path!,
      token,
      claims: JSON.parse(
        Buffer.from(token.split(".")[1]!, "base64url").toString(),
      ),
      ttl: Number(headers.TTL),
    };
    asked.push(push);
    const { status, body = "", headers: sent = {} } = answer(push, publicKey);
    const response = Object.assign(new EventEmitter(), {
      statusCode: status,
      headers: sent,
    });
    return Object.assign(new EventEmitter(), {
      write: () => true,
      end: () => {
        answered(response);
        response.emit("data", Buffer.from(body));
        response.emit("end");
      },
    });
  }) as unknown as typeof https.request);

  return { asked, taken, subscribedWith, answers };
}
