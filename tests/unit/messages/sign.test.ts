import { webcrypto } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  accessEnded,
  checkCall,
  checkFile,
  checkPass,
  checkSignIn,
  checkToken,
  SIGNATURE_HEADER,
  signCall,
  signFile,
  signInAgainAt,
  signPass,
  signToken,
  TIME_HEADER,
  type FileGrant,
  type KeyUse,
  type Secrets,
  type SignIn,
} from "@/lib/messages/sign";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const NOW = Date.UTC(2026, 11, 23, 20);
const ORIGIN = "https://app.example.org";

const old = "the-current-made-up-secret-for-tests";
const next = "the-next-made-up-secret-for-the-tests";
const secrets: Secrets = { current: old };

const maya = {
  memberId: "00000000-0000-4000-8000-000000000001",
  name: "Zoë Chen 🙂",
  origin: ORIGIN,
};
const signIn: SignIn = { ...maya, signedInAt: NOW, endsAt: NOW + 12 * HOUR };
const call = { method: "PUT", path: "/v1/settings", body: '{"version":1}' };
const file: FileGrant = {
  method: "GET",
  key: "c/one/two",
  until: NOW + HOUR,
  size: 100,
  type: "image/webp",
  name: "beach.webp",
  download: false,
};

const bytes = (value: string) => new TextEncoder().encode(value);

/** Signs any text with one use's key, worked out here apart from the code. */
async function forge(secret: string, use: KeyUse, text: string) {
  const { subtle } = webcrypto;
  const material = await subtle.importKey("raw", bytes(secret), "HKDF", false, [
    "deriveBits",
  ]);
  const bits = await subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: bytes(""), info: bytes(use) },
    material,
    256,
  );
  return hmac(new Uint8Array(bits), text);
}
async function hmac(raw: Uint8Array<ArrayBuffer>, text: string) {
  const { subtle } = webcrypto;
  const key = await subtle.importKey(
    "raw",
    raw,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return Buffer.from(await subtle.sign("HMAC", key, bytes(text))).toString(
    "base64url",
  );
}
const encode = (payload: unknown) =>
  Buffer.from(JSON.stringify(payload)).toString("base64url");
const seal = async (use: KeyUse, payload: unknown) =>
  `${encode(payload)}.${await forge(old, use, encode(payload))}`;

describe("A key for each use", () => {
  const uses: KeyUse[] = ["token", "call", "pass", "file", "restore"];
  // Fits a token and a pass alike, so only the key tells them apart.
  const payload = {
    ...maya,
    issuedAt: NOW,
    expiresAt: NOW + MINUTE,
    signedInAt: NOW,
  };

  it.each(uses)(
    "signed with the %s key opens only what it's for",
    async (use) => {
      const sealed = await seal(use, payload);
      expect((await checkToken(secrets, sealed, NOW)) !== null).toBe(
        use === "token",
      );
      expect((await checkPass(secrets, sealed, NOW)) !== null).toBe(
        use === "pass",
      );

      const hash = Buffer.from(
        await webcrypto.subtle.digest("SHA-256", bytes(call.body)),
      ).toString("base64url");
      const text = JSON.stringify([call.method, call.path, String(NOW), hash]);
      const headers = new Headers({
        [SIGNATURE_HEADER]: await forge(old, use, text),
        [TIME_HEADER]: String(NOW),
      });
      expect(await checkCall(secrets, call, headers, NOW)).toBe(use === "call");
      expect(await checkCall(secrets, call, headers, NOW, "restore")).toBe(
        use === "restore",
      );

      const { method, key, until, size, type, name, download } = file;
      const grant = [method, key, until, size, type, name, download];
      const signature = await forge(old, use, JSON.stringify(grant));
      expect(await checkFile(secrets, file, signature, NOW)).toBe(
        use === "file",
      );
    },
  );

  it("refuses the secret itself used as a key", async () => {
    const text = encode(payload);
    const sealed = `${text}.${await hmac(bytes(old), text)}`;
    expect(await checkToken(secrets, sealed, NOW)).toBeNull();
    expect(await checkPass(secrets, sealed, NOW)).toBeNull();
  });
});

describe("Changing the secret", () => {
  const both: Secrets = { current: old, next };

  it("takes what either secret signed, of every kind", async () => {
    for (const current of [old, next]) {
      const signer = { current };
      const token = await signToken(signer, maya, NOW);
      const pass = await signPass(signer, signIn, NOW);
      expect(await checkToken(both, token, NOW)).toEqual(signIn);
      expect(await checkPass(both, pass, NOW)).toEqual(signIn);
      for (const use of ["call", "restore"] as const) {
        const headers = new Headers(await signCall(signer, call, NOW, use));
        expect(await checkCall(both, call, headers, NOW, use)).toBe(true);
      }
      const signature = await signFile(signer, file);
      expect(await checkFile(both, file, signature, NOW)).toBe(true);
    }
  });

  it("signs with the current one", async () => {
    const token = await signToken(both, maya, NOW);
    expect(await checkToken({ current: old }, token, NOW)).toEqual(signIn);
    expect(await checkToken({ current: next }, token, NOW)).toBeNull();
  });

  it("refuses any other secret, and one no longer used", async () => {
    const other = { current: "another-made-up-secret-for-the-tests" };
    const token = await signToken(other, maya, NOW);
    expect(await checkToken(both, token, NOW)).toBeNull();
    const before = await signToken({ current: old }, maya, NOW);
    expect(await checkToken({ current: next }, before, NOW)).toBeNull();
  });

  it("never signs or checks with a missing or short secret", async () => {
    const token = await signToken(secrets, maya, NOW);
    for (const bad of [
      { current: "" },
      { current: "short" },
      { current: old, next: "short" },
      { current: undefined as unknown as string },
    ]) {
      await expect(signToken(bad, maya, NOW)).rejects.toThrow(/32 characters/);
      await expect(checkToken(bad, token, NOW)).rejects.toThrow(
        /32 characters/,
      );
    }
  });

  it("takes a blank next secret as none", async () => {
    const token = await signToken(secrets, maya, NOW);
    expect(await checkToken({ current: old, next: "" }, token, NOW)).toEqual(
      signIn,
    );
  });
});

describe("Tokens", () => {
  it("last 60 seconds", async () => {
    const token = await signToken(secrets, maya, NOW);
    expect(await checkToken(secrets, token, NOW + MINUTE)).toEqual(signIn);
    expect(await checkToken(secrets, token, NOW + MINUTE + 1)).toBeNull();
  });

  it("can't say they last longer, or were made later", async () => {
    const long = await seal("token", {
      ...maya,
      issuedAt: NOW,
      expiresAt: NOW + HOUR,
    });
    expect(await checkToken(secrets, long, NOW + MINUTE + 1)).toBeNull();
    const ahead = await seal("token", {
      ...maya,
      issuedAt: NOW + HOUR,
      expiresAt: NOW + HOUR + MINUTE,
    });
    expect(await checkToken(secrets, ahead, NOW)).toBeNull();
  });

  it("work when HQ's clock is a few seconds ahead", async () => {
    const token = await signToken(secrets, maya, NOW + 5 * SECOND);
    expect(await checkToken(secrets, token, NOW)).not.toBeNull();
  });

  it("are refused once anything in them changes", async () => {
    const token = await signToken(secrets, maya, NOW);
    const [text, mac] = token.split(".");
    const changed = encode({
      ...maya,
      memberId: "00000000-0000-4000-8000-000000000002",
      issuedAt: NOW,
      expiresAt: NOW + MINUTE,
    });
    const flipped = (mac[0] === "A" ? "B" : "A") + mac.slice(1);
    for (const bad of [
      `${changed}.${mac}`,
      `${text}.${flipped}`,
      `${text}.${mac.slice(0, 20)}`,
      `${text}.`,
      `.${mac}`,
      text,
      `${token}.${mac}`,
      ` ${token}`,
      `${token}!`,
      "",
      ".",
      "..",
    ])
      expect(await checkToken(secrets, bad, NOW), bad).toBeNull();
  });

  it("are refused, not a crash, when they're signed but don't fit", async () => {
    for (const payload of [{}, [], null, 7, { ...maya, issuedAt: "now" }])
      expect(
        await checkToken(secrets, await seal("token", payload), NOW),
      ).toBeNull();
  });

  it("can be offered as a subprotocol", async () => {
    expect(await signToken(secrets, maya, NOW)).toMatch(/^[A-Za-z0-9_.-]+$/);
  });
});

describe("Passes", () => {
  it("end 12 hours after the first token, however often they're renewed", async () => {
    let who = await checkToken(
      secrets,
      await signToken(secrets, maya, NOW),
      NOW + 30 * SECOND,
    );
    for (let hour = 1; hour < 12; hour++) {
      const pass = await signPass(secrets, who!, NOW + hour * HOUR);
      who = await checkPass(secrets, pass, NOW + hour * HOUR);
      expect(who).toEqual(signIn);
    }
    const last = await signPass(secrets, who!, NOW + 12 * HOUR - 1);
    expect(await checkPass(secrets, last, NOW + 12 * HOUR)).toEqual(signIn);
    expect(await checkPass(secrets, last, NOW + 12 * HOUR + 1)).toBeNull();
  });

  it("can't say they last longer, or leave out when they began", async () => {
    const fields = { ...maya, issuedAt: NOW, expiresAt: NOW + 48 * HOUR };
    const long = await seal("pass", { ...fields, signedInAt: NOW });
    expect(await checkPass(secrets, long, NOW + 12 * HOUR + 1)).toBeNull();
    const ahead = await seal("pass", {
      ...fields,
      signedInAt: NOW + 24 * HOUR,
    });
    expect(await checkPass(secrets, ahead, NOW)).toBeNull();
    const without = await seal("pass", fields);
    expect(await checkPass(secrets, without, NOW)).toBeNull();
  });
});

describe("Opening a connection", () => {
  it("takes a token or a pass from its own address only", async () => {
    for (const sealed of [
      await signToken(secrets, maya, NOW),
      await signPass(secrets, signIn, NOW),
    ]) {
      expect(await checkSignIn(secrets, sealed, ORIGIN, NOW)).toEqual(signIn);
      for (const origin of [
        null,
        "",
        "null",
        "https://other.example",
        `${ORIGIN}.other.example`,
        ORIGIN.replace("https", "http"),
        `${ORIGIN}/`,
      ])
        expect(await checkSignIn(secrets, sealed, origin, NOW)).toBeNull();
    }
  });

  it("ends what goes back to before access ended, and the 5 seconds after", () => {
    expect(accessEnded(NOW - 1, NOW)).toBe(true);
    expect(accessEnded(NOW, NOW)).toBe(true);
    expect(accessEnded(NOW + 5 * SECOND, NOW)).toBe(true);
    expect(accessEnded(NOW + 5 * SECOND + 1, NOW)).toBe(false);
    expect(accessEnded(signInAgainAt(NOW), NOW)).toBe(false);
  });
});

describe("Signed calls", () => {
  const signed = async () => new Headers(await signCall(secrets, call, NOW));

  it("last 5 minutes, either way", async () => {
    const headers = await signed();
    for (const [now, fine] of [
      [NOW, true],
      [NOW + 5 * MINUTE, true],
      [NOW + 5 * MINUTE + 1, false],
      [NOW - 5 * MINUTE, true],
      [NOW - 5 * MINUTE - 1, false],
    ] as const)
      expect(await checkCall(secrets, call, headers, now)).toBe(fine);
  });

  it("are refused when anything isn't what was signed", async () => {
    const headers = await signed();
    for (const other of [
      { ...call, method: "POST" },
      { ...call, path: "/v1/settings/" },
      { ...call, path: "/v1/settings?all=1" },
      { ...call, body: '{"version":2}' },
      { ...call, body: "" },
      { method: call.method, path: call.path },
    ])
      expect(await checkCall(secrets, other, headers, NOW)).toBe(false);
    headers.set(TIME_HEADER, String(NOW + 1));
    expect(await checkCall(secrets, call, headers, NOW)).toBe(false);
  });

  it("are refused without a signature or a real time", async () => {
    for (const name of [SIGNATURE_HEADER, TIME_HEADER]) {
      const headers = await signed();
      headers.delete(name);
      expect(await checkCall(secrets, call, headers, NOW)).toBe(false);
    }
    for (const time of ["", "NaN", "Infinity", "-1", "1e3", `${NOW}.0`]) {
      const headers = await signed();
      headers.set(TIME_HEADER, time);
      expect(await checkCall(secrets, call, headers, NOW), time).toBe(false);
    }
  });

  it("can have no body", async () => {
    const get = { method: "get", path: "/v1/reports" };
    const headers = new Headers(await signCall(secrets, get, NOW));
    const received = { ...get, method: "GET", body: "" };
    expect(await checkCall(secrets, received, headers, NOW)).toBe(true);
  });
});

describe("File addresses", () => {
  it("let only exactly what was signed, until their time", async () => {
    const signature = await signFile(secrets, file);
    const check = (change: Partial<FileGrant>, now = NOW) =>
      checkFile(secrets, { ...file, ...change }, signature, now);
    expect(await check({}, file.until)).toBe(true);
    expect(await check({}, file.until + 1)).toBe(false);
    for (const change of [
      { method: "PUT" },
      { key: "c/one/three" },
      { until: file.until + HOUR },
      { size: 101 },
      { type: "application/pdf" },
      { name: "beach.exe" },
      { download: true },
    ] satisfies Partial<FileGrant>[])
      expect(await check(change), JSON.stringify(change)).toBe(false);
  });
});
