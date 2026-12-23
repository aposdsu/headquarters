// Who the service lets in: HQ's signed calls, and a tab's token.
import { reset } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  callPath,
  offerProtocols,
  PROTOCOL,
} from "../../../../lib/messages/contract.ts";
import {
  SIGNATURE_HEADER,
  signCall,
  signToken,
  TIME_HEADER,
} from "../../../../lib/messages/sign.ts";
import worker from "../../src/index.ts";
import {
  closeTabs,
  everything,
  groupState,
  HQ,
  memberState,
  person,
  putMember,
  request,
  SECRETS,
  SERVICE,
  signed,
  tokenFor,
  upgrade,
  uuid,
  type Person,
} from "./service.ts";

beforeEach(reset);
afterEach(closeTabs);

const OTHER = { current: "another-made-up-secret-that-is-not-ours" };

const who = person();
const chatId = uuid();
const calls = [
  {
    name: "a chat's state",
    path: callPath("chat", chatId),
    body: { state: { ...groupState([who]), version: 5 }, lines: [] },
  },
  {
    name: "a member's state",
    path: callPath("member", who.memberId),
    body: memberState(who, { version: 5 }),
  },
  {
    name: "the settings",
    path: callPath("settings"),
    body: { version: 5, appName: "Made Up App" },
  },
];

describe("A call from HQ", () => {
  for (const { name, path, body } of calls) {
    it(`Confirm ${name} with a wrong, missing or old signature is answered 401 and changes nothing`, async () => {
      const text = JSON.stringify(body);
      const call = { method: "PUT", path, body: text };
      const now = Date.now();
      const good = await signCall(SECRETS, call, now);
      const wrong: [string, Record<string, string>][] = [
        ["no signature", {}],
        ["no time", { [SIGNATURE_HEADER]: good[SIGNATURE_HEADER] }],
        ["a time alone", { [TIME_HEADER]: good[TIME_HEADER] }],
        ["another secret", await signCall(OTHER, call, now)],
        ["another body", await signCall(SECRETS, { ...call, body: "{}" }, now)],
        [
          "another path",
          await signCall(SECRETS, { ...call, path: `${path}x` }, now),
        ],
        [
          "another method",
          await signCall(SECRETS, { ...call, method: "POST" }, now),
        ],
        ["the restore key", await signCall(SECRETS, call, now, "restore")],
        ["a changed time", { ...good, [TIME_HEADER]: String(now + 1) }],
        ["six minutes old", await signCall(SECRETS, call, now - 6 * 60_000)],
      ];
      const before = await everything();

      for (const [what, headers] of wrong) {
        const response = await request("PUT", path, text, headers);
        expect(response.status, what).toBe(401);
      }
      expect(await everything()).toEqual(before);

      const accepted = await request("PUT", path, text, good);
      expect(accepted.status, "signed properly").toBe(200);
      expect(await accepted.json()).toEqual({ version: 5 });
      expect(await everything()).not.toEqual(before);
    });
  }

  it("Confirm a call with no signature is refused without its body being read", async () => {
    const path = callPath("member", who.memberId);
    const now = Date.now();
    const good = await signCall(
      SECRETS,
      { method: "PUT", path, body: "{}" },
      now,
    );
    const unsigned: Record<string, string>[] = [
      {},
      { [TIME_HEADER]: good[TIME_HEADER] },
      { [SIGNATURE_HEADER]: good[SIGNATURE_HEADER] },
    ];
    for (const headers of unsigned) {
      // Handed to the Worker itself, to see afterwards whether it read it.
      const call = new Request(SERVICE + path, {
        method: "PUT",
        headers,
        body: "{}",
      }) as Parameters<typeof worker.fetch>[0];
      const response = await worker.fetch(call, env);
      expect(response.status).toBe(401);
      expect(call.bodyUsed, JSON.stringify(Object.keys(headers))).toBe(false);
    }
  });

  it("Confirm everything under /v1/ but the status and the connection needs a signed call", async () => {
    for (const [method, path] of [
      ["POST", "/v1/members/close"],
      ["POST", "/v1/versions"],
      ["GET", "/v1/chats"],
      ["PUT", "/v1/anything-else"],
    ]) {
      const response = await request(method, path);
      expect(response.status, `${method} ${path}`).toBe(401);
    }
    const status = await request("GET", "/v1/status");
    expect(status.status).toBe(200);
    expect(await status.json()).toEqual({ ok: true, pausedUntil: null });
  });
});

describe("A connection", () => {
  it("Confirm a wrong or old token, or another origin than the token's, is refused without the reason in an address", async () => {
    // Someone who may connect, so each refusal is for the thing that's wrong.
    await putMember(who);
    const good = await tokenFor(who);
    const [payload, signature] = good.split(".");
    const offers: [string, string[] | null, string | null][] = [
      ["no subprotocol", null, HQ],
      ["no token", [PROTOCOL], HQ],
      ["a token that isn't one", offerProtocols("not-a-token"), HQ],
      [
        "another secret",
        offerProtocols(
          await signToken(OTHER, { ...who, origin: HQ }, Date.now()),
        ),
        HQ,
      ],
      ["a changed token", offerProtocols(`${payload}x.${signature}`), HQ],
      [
        "older than 60 seconds",
        offerProtocols(await tokenFor(who, HQ, Date.now() - 61_000)),
        HQ,
      ],
      ["the token without app-messages.v1", [`token.${good}`], HQ],
      ["no Origin", offerProtocols(good), null],
      ["another Origin", offerProtocols(good), "http://other.made-up.test"],
      [
        "an Origin that only starts the same",
        offerProtocols(good),
        `${HQ}.evil`,
      ],
    ];

    for (const [what, protocols, origin] of offers) {
      const response = await upgrade(protocols, origin);
      expect(response.webSocket, what).toBeNull();
      expect(response.status, what).toBeGreaterThanOrEqual(400);
      expect(response.status, what).toBeLessThan(500);
      expect(response.headers.get("Location"), what).toBeNull();
    }

    const accepted = await upgrade(offerProtocols(good), HQ);
    expect(accepted.status, "the same token from its own origin").toBe(101);
    accepted.webSocket!.accept();
    accepted.webSocket!.close(1000);
  });

  it("Confirm someone HQ says may not use messages is refused a connection, until HQ says they may", async () => {
    const shut = person("Made Up Shut Out");
    const tries = async () => upgrade(offerProtocols(await tokenFor(shut)), HQ);
    // A chat names them first, so HQ's first word on them wins at any version.
    const sent = await signed("PUT", callPath("chat", uuid()), {
      state: groupState([shut]),
      lines: [],
    });
    expect(sent.status).toBe(200);
    await putMember(shut, { version: 0, mayUse: false });

    const refused = await tries();
    expect(refused.webSocket).toBeNull();
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.status).toBeLessThan(500);
    expect(refused.headers.get("Location")).toBeNull();

    await putMember(shut, { version: 1, mayUse: true });
    const accepted = await tries();
    expect(accepted.status).toBe(101);
    accepted.webSocket!.accept();
    accepted.webSocket!.close(1000);
  });

  it("Confirm someone is refused until HQ has sent their own state, though a chat names them", async () => {
    const unknown = person("Made Up Unknown");
    const named = person("Made Up Named");
    const sent = await signed("PUT", callPath("chat", uuid()), {
      state: groupState([named]),
      lines: [],
    });
    expect(sent.status).toBe(200);
    const tries = async (one: Person) =>
      upgrade(offerProtocols(await tokenFor(one)), HQ);

    for (const one of [unknown, named]) {
      const refused = await tries(one);
      expect(refused.webSocket, one.name).toBeNull();
      expect(refused.status, one.name).toBe(401);
    }

    for (const one of [unknown, named]) {
      await putMember(one);
      const accepted = await tries(one);
      expect(accepted.status, one.name).toBe(101);
      accepted.webSocket!.accept();
      accepted.webSocket!.close(1000);
    }
  });

  it("Confirm the answer names app-messages.v1 alone and never holds the token", async () => {
    await putMember(who);
    const token = await tokenFor(who);
    const response = await upgrade(offerProtocols(token), HQ);
    expect(response.status).toBe(101);
    response.webSocket!.accept();
    expect(response.headers.get("Sec-WebSocket-Protocol")).toBe(
      "app-messages.v1",
    );
    const headers = JSON.stringify([...response.headers]);
    for (const part of [token, ...token.split("."), "token."]) {
      expect(headers).not.toContain(part);
    }
    response.webSocket!.close(1000);
  });

  it("Confirm the service has a bucket of its own on this computer", async () => {
    await env.FILES.put("made-up-file", "made up");
    expect(await (await env.FILES.get("made-up-file"))?.text()).toBe("made up");
  });

  it("Confirm a signed call with a body that doesn't fit is refused and changes nothing", async () => {
    const before = await everything();
    const response = await signed("PUT", callPath("settings"), {
      version: -1,
    });
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.status).toBeLessThan(500);
    expect(await everything()).toEqual(before);
  });
});
