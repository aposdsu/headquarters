import { describe, expect, it } from "vitest";
import { z } from "zod";
import { isUuid, UUID_SOURCE } from "@/lib/uuid";

describe("isUuid", () => {
  it("refuses 36 dashes, which the database refuses", () => {
    expect(isUuid("-".repeat(36))).toBe(false);
  });

  it("accepts a generated id and the nil id", () => {
    expect(isUuid(crypto.randomUUID())).toBe(true);
    expect(isUuid("00000000-0000-0000-0000-000000000000")).toBe(true);
  });

  it("refuses text that is not an id", () => {
    expect(isUuid("")).toBe(false);
    expect(isUuid("new")).toBe(false);
    expect(isUuid(`${crypto.randomUUID()}x`)).toBe(false);
  });
});

describe("isUuid against the schema the server uses", () => {
  it.each([
    crypto.randomUUID(),
    crypto.randomUUID().toUpperCase(),
    "00000000-0000-0000-0000-000000000000",
    "ffffffff-ffff-ffff-ffff-ffffffffffff",
    "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF",
    "12345678-1234-0234-8234-123456789012",
    "12345678-1234-1234-c234-123456789012",
    "-".repeat(36),
    "",
  ])("agrees on %j", (text) => {
    expect(isUuid(text)).toBe(z.uuid().safeParse(text).success);
  });
});

describe("UUID_SOURCE", () => {
  it("finds an id inside a path and not 36 dashes", () => {
    const pattern = new RegExp(`^/events/(${UUID_SOURCE})$`, "i");
    const id = crypto.randomUUID();
    expect(pattern.exec(`/events/${id}`)?.[1]).toBe(id);
    expect(pattern.test(`/events/${"-".repeat(36)}`)).toBe(false);
  });
});
