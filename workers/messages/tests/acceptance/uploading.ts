// What the tests about photos and files share: made-up files, asking for a
// place, sending to an address the way a browser does, and what's in the bucket.
import { runDurableObjectAlarm } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { expect } from "vitest";
import {
  callPath,
  type Command,
  type EventOf,
  type MessageView,
} from "../../../../lib/messages/contract.ts";
import {
  chapter,
  HQ,
  sendCommand,
  SERVICE,
  signed,
  uuid,
  type Tab,
} from "./service.ts";
import { HOUR, MINUTE, openChat, tick } from "./helpers.ts";

export const DAY = 24 * HOUR;
export const DOCX =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// ---- Made-up files: only the first bytes matter to the service ----

const text = (value: string) => new TextEncoder().encode(value);

/** These bytes first, filled with zeros up to a size. */
function starting(first: Uint8Array, size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(first);
  return bytes;
}

export const jpeg = (size = 200) =>
  starting(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), size);
export const webp = (size = 120) =>
  starting(text("RIFF\x10\x00\x00\x00WEBPVP8 "), size);
export const pdf = (size = 90) => starting(text("%PDF-1.7\n"), size);
export const office = (size = 80) => starting(text("PK\x03\x04"), size);
export const html = (size = 90) =>
  starting(text("<!doctype html><script>alert(1)</script>"), size);

export type Upload = {
  id: string;
  bytes: Uint8Array;
  small: Uint8Array | null;
  asked: Extract<Command, { type: "attach" }>["files"][number];
};

export function photo(size = 200, smallSize = 120): Upload {
  const id = uuid();
  return {
    id,
    bytes: jpeg(size),
    small: webp(smallSize),
    asked: {
      kind: "photo",
      id,
      name: "made-up.jpg",
      type: "image/jpeg",
      size,
      width: 40,
      height: 30,
      small: { type: "image/webp", size: smallSize },
    },
  };
}

export function file(
  name = "notes.pdf",
  type: "application/pdf" | typeof DOCX = "application/pdf",
  bytes: Uint8Array = type === DOCX ? office() : pdf(),
): Upload {
  const id = uuid();
  return {
    id,
    bytes,
    small: null,
    asked: { kind: "file", id, name, type, size: bytes.length },
  };
}

// ---- Asking and sending ----

export const attaching = (
  chatId: string,
  uploads: Upload[],
  over: { chatPhoto?: true } = {},
) =>
  ({
    type: "attach",
    requestId: uuid(),
    chatId,
    files: uploads.map((one) => one.asked),
    ...over,
  }) satisfies Command;

export type Places = EventOf<"attached">["files"];

export async function attach(
  tab: Tab,
  chatId: string,
  uploads: Upload[],
  over: { chatPhoto?: true } = {},
): Promise<Places> {
  tick();
  const answer = await tab.ask(attaching(chatId, uploads, over));
  expect(answer, "the answer to attach").toMatchObject({ type: "attached" });
  return (answer as EventOf<"attached">).files;
}

export async function refused(
  tab: Tab,
  command: Command,
  why: string,
  what = command.type as string,
): Promise<void> {
  tick();
  expect(await tab.ask(command), what).toMatchObject({ type: "refused", why });
}

/** Any refusal at all, for what may be refused for more than one reason. */
export async function refusedAtAll(
  tab: Tab,
  command: Command,
  what: string,
): Promise<void> {
  tick();
  expect(await tab.ask(command), what).toMatchObject({ type: "refused" });
}

/** A browser on HQ's page sending a file to an address. */
export function sendTo(
  address: string,
  bytes: Uint8Array,
  type: string,
): Promise<Response> {
  return exports.default.fetch(SERVICE + address, {
    method: "PUT",
    body: bytes,
    headers: { "Content-Type": type, Origin: HQ },
  });
}

export const show = (address: string) =>
  exports.default.fetch(SERVICE + address);

/** A refusal says nothing about why. */
export async function expectNo(
  response: Response,
  what: string,
): Promise<void> {
  expect(response.status, what).toBeGreaterThanOrEqual(400);
  expect(response.status, what).toBeLessThan(500);
  expect(await response.text(), what).toBe("");
}

export async function expectShows(
  address: string,
  bytes: Uint8Array,
): Promise<Response> {
  const response = await show(address);
  expect(response.status, "looking").toBe(200);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  return response;
}

async function accepted(response: Response): Promise<void> {
  expect(response.status, await response.text()).toBe(204);
}

/** Asks for places and sends every file to its own. */
export async function upload(
  tab: Tab,
  chatId: string,
  uploads: Upload[],
  over: { chatPhoto?: true } = {},
): Promise<Places> {
  const places = await attach(tab, chatId, uploads, over);
  for (const [i, one] of uploads.entries()) {
    await accepted(await sendTo(places[i]!.put, one.bytes, one.asked.type));
    if (one.asked.kind === "photo") {
      await accepted(
        await sendTo(places[i]!.putSmall!, one.small!, one.asked.small.type),
      );
    }
  }
  return places;
}

export const sending = (chatId: string, files: string[], words = "") => ({
  ...sendCommand(chatId, words),
  files,
});

/** Uploads these and sends them in a message, whose id it answers. */
export async function share(
  tab: Tab,
  chatId: string,
  uploads: Upload[],
  words = "",
): Promise<string> {
  await upload(tab, chatId, uploads);
  tick();
  const command = sending(
    chatId,
    uploads.map((one) => one.id),
    words,
  );
  expect(await tab.ask(command), "send").toMatchObject({ type: "sent" });
  return command.messageId;
}

export async function messageOf(
  tab: Tab,
  chatId: string,
  messageId: string,
): Promise<MessageView> {
  const opened = await openChat(tab, chatId);
  const found = opened.items.find((item) => item.id === messageId);
  expect(found, "the message").toBeDefined();
  return found as MessageView;
}

export async function linksFor(tab: Tab, chatId: string, fileIds: string[]) {
  tick();
  const answer = await tab.ask({
    type: "links",
    requestId: uuid(),
    chatId,
    fileIds,
  });
  expect(answer, "the answer to links").toMatchObject({ type: "links" });
  return (answer as EventOf<"links">).files;
}

// ---- What's kept ----

export const keys = async () =>
  (await env.FILES.list()).objects.map((one) => one.key).sort();

export const keyOf = (address: string) =>
  new URL(SERVICE + address).pathname.slice("/v1/files/".length);

export async function filesTotal(): Promise<number> {
  const response = await signed("GET", callPath("files-total"), undefined);
  expect(response.status, "files-total").toBe(200);
  return ((await response.json()) as { bytes: number }).bytes;
}

/** Runs what's due, a few times so what it starts can finish. */
export async function due(): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    tick(MINUTE);
    await runDurableObjectAlarm(chapter());
  }
}

/** Days go by, with the service's own timer and HQ's daily question. */
export async function days(count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    tick(DAY);
    await due();
    await filesTotal();
  }
}
