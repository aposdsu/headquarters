import { createHmac, timingSafeEqual } from "node:crypto";
import { now } from "./clock.ts";

// Authenticator app codes (RFC 6238), made the way Better Auth's two-step
// plugin makes them: the secret's UTF-8 bytes as the key, SHA-1, 6 digits
// every 30 seconds, and the code before and after the current one accepted.
// HQ needs its own for the steps Better Auth doesn't have: setting up while
// signing in, and changing an app while the old one keeps working.

const PERIOD = 30;
const DIGITS = 6;
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

function hotp(secret: string, counter: number): string {
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const mac = createHmac("sha1", Buffer.from(secret, "utf8"))
    .update(message)
    .digest();
  const offset = mac[mac.length - 1] & 15;
  const number = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(number % 10 ** DIGITS).padStart(DIGITS, "0");
}

/** The code an authenticator app shows for this secret at `at`. */
export function totpCode(secret: string, at = now().getTime()): string {
  return hotp(secret, Math.floor(at / 1000 / PERIOD));
}

/** Whether a typed code is the current one, or the one just before or after. */
export function checkTotp(secret: string, code: string, at = now().getTime()) {
  const typed = Buffer.from(code.replace(/\s/g, ""));
  const counter = Math.floor(at / 1000 / PERIOD);
  let matched = false;
  for (const step of [-1, 0, 1]) {
    const expected = Buffer.from(hotp(secret, counter + step));
    if (expected.length === typed.length && timingSafeEqual(expected, typed)) {
      matched = true;
    }
  }
  return matched;
}

/** The `otpauth://` link an authenticator app reads, as Better Auth writes it. */
export function totpUri(secret: string, issuer: string, account: string) {
  const params = new URLSearchParams({
    secret: base32(Buffer.from(secret, "utf8")),
    issuer,
    digits: String(DIGITS),
    period: String(PERIOD),
  });
  return `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?${params}`;
}
