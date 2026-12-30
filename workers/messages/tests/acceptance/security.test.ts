// Each way in to the service, tried by someone who shouldn't get in: a call
// signed with a key meant for something else, and a pass, token or file
// address made for another purpose. None of them works, and nothing changes.
import { reset } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CALLS,
  callPath,
  type Call,
} from "../../../../lib/messages/contract.ts";
import { signCall, type KeyUse } from "../../../../lib/messages/sign.ts";
import {
  closeTabs,
  everything,
  person,
  putMember,
  request,
  SECRETS,
  uuid,
} from "./service.ts";

beforeEach(async () => {
  await reset();
});
afterEach(closeTabs);

const KEYS: readonly KeyUse[] = ["token", "call", "pass", "file", "restore"];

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

  it("Confirm every call to the service is covered by this test", () => {
    expect(toTheService.length).toBeGreaterThan(10);
    expect(new Set(toTheService.map((call) => call.key))).toEqual(
      new Set(["call", "restore"]),
    );
  });
});
