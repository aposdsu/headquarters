import { describe, expect, it } from "vitest";
import {
  checkCode,
  checkPass,
  codeStep,
  matchTypedCode,
  makeCode,
  makePass,
  typedCodes,
  readCode,
} from "@/server/check-in/codes";

const event = "0b8f6a2e-3c1d-4e5f-9a7b-1c2d3e4f5a6b";
const other = "7d1e2f3a-4b5c-4d6e-8f9a-0b1c2d3e4f5a";
const member = "11111111-2222-4333-8444-555555555555";
const key = "a".repeat(64);
const at = (s: number) => new Date(Date.UTC(2027, 2, 2, 14) + s * 1000);

describe("check-in codes", () => {
  it("accepts the current code and names its event", () => {
    const code = makeCode(event, key, at(0));
    expect(checkCode(code, key, at(5))).toBe("valid");
    expect(readCode(code)?.eventId).toBe(event);
  });

  it("changes every 20 seconds", () => {
    expect(makeCode(event, key, at(0))).toBe(makeCode(event, key, at(19)));
    expect(makeCode(event, key, at(0))).not.toBe(makeCode(event, key, at(20)));
  });

  it("keeps the code before valid for 10 more seconds, then refuses it", () => {
    const code = makeCode(event, key, at(0));
    expect(checkCode(code, key, at(29))).toBe("valid");
    expect(checkCode(code, key, at(30))).toBe("expired");
    expect(checkCode(code, key, at(600))).toBe("expired");
  });

  it("refuses a code signed with another key, changed, or made up", () => {
    const code = makeCode(event, key, at(0));
    expect(checkCode(code, "b".repeat(64), at(0))).toBe("forged");
    const changed = (code[30] === "A" ? "B" : "A") + "";
    expect(
      checkCode(code.slice(0, 30) + changed + code.slice(31), key, at(0)),
    ).toBe("forged");
    expect(checkCode("not-a-code", key, at(0))).toBe("forged");
    // Decodes to the same bytes, but isn't how HQ wrote it.
    const spare =
      code.slice(0, -1) + String.fromCharCode(code.charCodeAt(42) ^ 1);
    expect(checkCode(spare, key, at(0))).toBe("forged");
  });

  it("can't be moved to another event or a later time", () => {
    const code = Buffer.from(makeCode(event, key, at(0)), "base64url");
    const otherEvent = Buffer.concat([
      Buffer.from(other.replaceAll("-", ""), "hex"),
      code.subarray(16),
    ]).toString("base64url");
    expect(checkCode(otherEvent, key, at(0))).toBe("forged");
    const later = Buffer.from(code);
    later.writeUInt32BE(later.readUInt32BE(16) + 30, 16);
    expect(checkCode(later.toString("base64url"), key, at(600))).toBe("forged");
  });

  it("gives a pass that only works for the member who scanned, for a few minutes", () => {
    const pass = makePass(event, member, key, at(0));
    expect(checkPass(pass, event, member, key, at(120))).toBe("valid");
    expect(checkPass(pass, event, member, key, at(181))).toBe("expired");
    expect(
      checkPass(
        pass,
        event,
        "99999999-2222-4333-8444-555555555555",
        key,
        at(1),
      ),
    ).toBe("forged");
    expect(checkPass(pass, other, member, key, at(1))).toBe("forged");
  });
});

describe("the code to type", () => {
  const events = [
    { id: event, key: "a-secret" },
    { id: other, key: "another" },
  ];
  const at = new Date("2027-03-02T14:00:00Z");
  const after = (ms: number) => new Date(at.getTime() + ms);
  const code = typedCodes(events, codeStep(at)).get(event)!;

  it("is six characters that don't read alike", () => {
    expect(code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });

  it("finds its event, however it's typed", () => {
    const loose = ` ${code.slice(0, 3).toLowerCase()} ${code.slice(3)} `;
    expect(matchTypedCode(loose, events, at)).toBe(event);
  });

  it("lasts its 20 seconds and 10 more", () => {
    expect(matchTypedCode(code, events, after(29_999))).toBe(event);
    expect(matchTypedCode(code, events, after(30_000))).toBeNull();
  });

  it("is never the same for two events", () => {
    // Listed twice, the event draws the same code first, so it has to redraw.
    const twice = [events[0]!, events[0]!];
    expect(typedCodes(twice, 1).get(event)).not.toBe(
      typedCodes([events[0]!], 1).get(event),
    );
  });
});
