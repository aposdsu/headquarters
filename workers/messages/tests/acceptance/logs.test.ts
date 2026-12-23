// What the service writes to its logs while it does everything it does.
import { evictDurableObject, reset } from "cloudflare:test";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { callPath, offerProtocols } from "../../../../lib/messages/contract.ts";
import { signCall } from "../../../../lib/messages/sign.ts";
import {
  chapter,
  closeTabs,
  connect,
  HQ,
  inObject,
  makeChat,
  memberState,
  person,
  putMember,
  putSettings,
  request,
  SECRET,
  SECRETS,
  sendCommand,
  signed,
  tokenFor,
  upgrade,
  uuid,
} from "./service.ts";

beforeEach(reset);
afterEach(() => {
  closeTabs();
  vi.restoreAllMocks();
});

/** Everything in a value, the parts an error doesn't list included. */
function written(value: unknown, seen = new Set<unknown>()): string {
  if (typeof value !== "object" || value === null) return String(value);
  if (seen.has(value)) return "";
  seen.add(value);
  const keys = new Set(Object.getOwnPropertyNames(value));
  if (value instanceof Error) {
    for (const key of ["name", "message", "stack", "cause"]) keys.add(key);
  }
  const held =
    value instanceof Map || value instanceof Set
      ? [...value]
      : ([] as unknown[]);
  return [
    ...[...keys].map(
      (key) =>
        `${key}: ${written((value as Record<string, unknown>)[key], seen)}`,
    ),
    ...held.map((one) => written(one, seen)),
  ].join(" ");
}

it("Confirm nothing the service logs holds message text, names, tokens or addresses", async () => {
  const lines: string[] = [];
  const methods = Object.keys(console).filter(
    (key) => typeof console[key as keyof Console] === "function",
  );
  for (const method of new Set([
    ...methods,
    "log",
    "info",
    "warn",
    "error",
    "debug",
    "trace",
  ])) {
    vi.spyOn(console, method as "log").mockImplementation((...args) => {
      lines.push(args.map((one) => written(one)).join(" "));
    });
  }
  // The object writes to the console this test is listening to.
  await inObject(() => console.log("made-up-canary"));
  expect(lines.join("\n")).toContain("made-up-canary");

  const a = person("Quillon Vantablack");
  const b = person("Persimmon Delacroix");
  const endpoint = "https://push.made-up.test/device/kumquat";
  const chatName = "Moonlit Owls Committee";
  await putSettings({
    version: 1,
    appUrl: HQ,
    appName: "Made Up App",
    posthog: {
      token: "made-up-posthog-token",
      address: "https://measure.made-up.test",
    },
  });
  const chatId = await makeChat([a, b], { name: chatName });
  await putMember(a, {
    version: 2,
    devices: [{ endpoint, p256dh: "made-up-p256dh", auth: "made-up-auth" }],
  });

  // Calls that are refused.
  const path = callPath("member", a.memberId);
  await request("PUT", path, JSON.stringify({ name: a.name }));
  await request(
    "PUT",
    path,
    a.name,
    await signCall(SECRETS, { method: "PUT", path, body: a.name }, 1),
  );
  await signed("PUT", path, { name: b.name, endpoint });
  const notJson = `{"name": ${chatName}`;
  await request(
    "PUT",
    path,
    notJson,
    await signCall(SECRETS, { method: "PUT", path, body: notJson }, Date.now()),
  );

  // Connections that are refused.
  const token = await tokenFor(a);
  const oldToken = await tokenFor(a, HQ, Date.now() - 61_000);
  await upgrade(offerProtocols(token), "http://elsewhere.made-up.test");
  await upgrade(offerProtocols(oldToken), HQ);
  await upgrade(offerProtocols(`${token}x`), HQ);

  // A connection, and everything that can go wrong on it.
  const writer = await connect(a);
  const reader = await connect(b);
  const words = "The password is under the zebrawood bench";
  const first = sendCommand(chatId, words);
  await writer.ask(first);
  await reader.next("message");
  await writer.ask({ ...first, requestId: uuid() });
  await writer.ask(sendCommand(uuid(), words));
  await writer.ask(sendCommand(chatId, `${words} ${"x".repeat(2_000)}`));
  writer.socket.send(`{"text": "${words}`);
  writer.socket.send(JSON.stringify({ type: words, requestId: uuid() }));
  writer.socket.send(JSON.stringify({ ...first, chatId: a.name }));
  await writer.caughtUp();

  // A save that fails, with an error whose message holds what was being saved,
  // as a database's or a library's message can, on lines written like the ones
  // that say where in the code it happened.
  await inObject((state) => {
    state.storage.sql.exec(
      `CREATE TRIGGER made_up_failure BEFORE INSERT ON messages
       BEGIN SELECT RAISE(ABORT, 'made-up failure saving zebrawood\n    at zebrawood (${b.name}:1:1)\n    at ${words}'); END`,
    );
  });
  expect(await writer.ask(sendCommand(chatId, words))).toMatchObject({
    type: "refused",
    why: "failed",
  });
  await inObject((state) => {
    state.storage.sql.exec("DROP TRIGGER made_up_failure");
  });

  // And one of HQ's calls that fails the same way.
  await inObject((state) => {
    state.storage.sql.exec(
      `CREATE TRIGGER made_up_call_failure BEFORE INSERT ON members
       BEGIN SELECT RAISE(ABORT, 'made-up failure saving ${a.name}\n    at ${a.name} (${endpoint}:1:1)\n    at ${chatName}'); END`,
    );
  });
  const failed = await signed("PUT", path, memberState(a, { version: 9 }));
  expect(failed.status).toBe(503);
  await inObject((state) => {
    state.storage.sql.exec("DROP TRIGGER made_up_call_failure");
  });

  await evictDurableObject(chapter());
  await writer.ask(sendCommand(chatId, words));
  writer.socket.close(1000);
  reader.socket.close(1000);
  await request("GET", "/v1/status");

  const log = lines.join("\n");
  for (const secret of [
    words,
    "zebrawood",
    a.name,
    b.name,
    "Quillon",
    "Persimmon",
    chatName,
    token,
    token.split(".")[0],
    token.split(".")[1],
    oldToken,
    SECRET,
    "made-up-posthog-token",
    "made-up-p256dh",
    "made-up-auth",
    endpoint,
    HQ,
    "hq.made-up.test",
    "elsewhere.made-up.test",
    "measure.made-up.test",
    "messages.made-up.test",
  ]) {
    expect(log).not.toContain(secret);
  }
});
