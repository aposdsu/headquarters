import { expect, it } from "vitest";
import { checkTotp, totpCode, totpUri } from "@/server/totp.ts";

// RFC 6238's SHA-1 test key and times, cut to 6 digits.
const KEY = "12345678901234567890";

it("makes the RFC 6238 codes", () => {
  expect(totpCode(KEY, 59_000)).toBe("287082");
  expect(totpCode(KEY, 1_111_111_109_000)).toBe("081804");
  expect(totpCode(KEY, 20_000_000_000_000)).toBe("353130");
});

it("accepts the code before and after the current one, and nothing further", () => {
  const at = 1_111_111_109_000;
  expect(checkTotp(KEY, totpCode(KEY, at - 30_000), at)).toBe(true);
  expect(checkTotp(KEY, totpCode(KEY, at + 30_000), at)).toBe(true);
  expect(checkTotp(KEY, totpCode(KEY, at - 60_000), at)).toBe(false);
  expect(checkTotp(KEY, "12345", at)).toBe(false);
});

it("writes the key in base32 in the authenticator link", () => {
  const uri = new URL(totpUri(KEY, "APO App", "jo@example.edu"));
  expect(uri.protocol).toBe("otpauth:");
  expect(uri.searchParams.get("secret")).toBe(
    "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ",
  );
  expect(uri.searchParams.get("issuer")).toBe("APO App");
});
