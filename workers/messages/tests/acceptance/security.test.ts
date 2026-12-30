// Each call to the service, tried by someone who shouldn't get in: signed with
// a key meant for something else, or with what a token, a pass or a file
// address carries. None of them works, and nothing changes.
import { reset } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CALLS,
  callPath,
  type Call,
} from "../../../../lib/messages/contract.ts";
import {
  SIGNATURE_HEADER,
  signCall,
  signFile,
  signPass,
  signToken,
  TIME_HEADER,
} from "../../../../lib/messages/sign.ts";
import {
  closeTabs,
  everything,
  person,
  putMember,
  request,
  HQ,
  SECRETS,
  uuid,
} from "./service.ts";

beforeEach(async () => {
  await reset();
});
afterEach(closeTabs);

const KEYS = ["call", "restore"] as const;

/** A call's address, with an id where it's about one. */
const addressOf = (call: Call) =>
  callPath(call.name, call.path.includes("{id}") ? uuid() : undefined);

const toTheService = CALLS.filter((call) => call.to === "service");

describe("Calls to the service signed with the wrong key", () => {
  for (const call of toTheService) {
    it(`Confirm ${call.name} is refused when signed with any key but its own, and changes nothing`, async () => {
      await putMember(person("Made Up Person"));
      const path = addressOf(call);
      const body = call.method === "GET" ? "" : "{}";
      const before = await everything();

      for (const key of KEYS.filter((one) => one !== call.key)) {
        const headers = await signCall(
          SECRETS,
          { method: call.method, path, body },
          Date.now(),
          key,
        );
        const response = await request(
          call.method,
          path,
          body || undefined,
          headers,
        );
        expect(response.status, `signed as ${key}`).toBe(401);
      }
      expect(await everything()).toEqual(before);
    });
  }

  for (const call of toTheService) {
    it(`Confirm ${call.name} is refused when signed with what a token, a pass or a file address carries, and changes nothing`, async () => {
      const who = person("Made Up Person");
      await putMember(who);
      const path = addressOf(call);
      const body = call.method === "GET" ? "" : "{}";
      const before = await everything();
      const now = Date.now();
      const sealed = { memberId: who.memberId, name: who.name, origin: HQ };
      const token = await signToken(SECRETS, sealed, now);
      const pass = await signPass(
        SECRETS,
        { ...sealed, signedInAt: now, endsAt: now + 60_000 },
        now,
      );
      const file = await signFile(SECRETS, {
        method: "GET",
        key: "made-up-key",
        until: now + 60_000,
        size: 1,
        type: "application/pdf",
        name: "made-up.pdf",
        download: false,
      });
      const carried = {
        token: token.split(".")[1]!,
        pass: pass.split(".")[1]!,
        file,
      };

      for (const [what, signature] of Object.entries(carried)) {
        const response = await request(call.method, path, body || undefined, {
          [SIGNATURE_HEADER]: signature,
          [TIME_HEADER]: String(now),
        });
        expect(response.status, `signed as a ${what}`).toBe(401);
      }
      expect(await everything()).toEqual(before);
    });
  }

  it("Confirm every call to the service is covered by this test", () => {
    expect(toTheService.length).toBeGreaterThan(10);
    expect(new Set(toTheService.map((call) => call.key))).toEqual(
      new Set(["call", "restore"]),
    );
  });
});
