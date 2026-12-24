import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  dropOld,
  forget,
  keepPlain,
  read,
  sent,
  shownWith,
  writingIn,
} from "@/app/(app)/(shell)/messages/link-cards/writing";
import { createModel } from "@/app/(app)/(shell)/messages/model";
import type { MessagesEvent } from "@/lib/messages/contract";

// The box shows a link's card only while the service still has it for the message.

const CHAT = "0b8e4a52-0000-4000-8000-000000000001";
const LINK = "https://news.example.org/a";
const MINUTE = 60_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.stubGlobal("window", { location: { origin: "https://hq.example.org" } });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function pasted() {
  const model = createModel();
  const card = {
    kind: "link" as const,
    address: LINK,
    site: "news.example.org",
    title: "Made up",
    video: false,
    picture: null,
  };
  const ask = vi.spyOn(model, "ask").mockResolvedValue({
    type: "link",
    requestId: CHAT,
    card,
  } as MessagesEvent);
  await read(model, CHAT, LINK);
  const shown = () => shownWith(model.state, CHAT, LINK)?.card ?? null;
  return { model, ask, shown };
}

it("shows a card for a little less than the service keeps it, even when nothing has dropped it yet", async () => {
  const { model, shown } = await pasted();
  vi.setSystemTime(Date.now() + 9 * MINUTE);
  dropOld(model, CHAT);
  expect(shown()).toMatchObject({ title: "Made up" });
  vi.setSystemTime(Date.now() + MINUTE);
  expect(shown()).toBeNull();
  dropOld(model, CHAT);
  expect(writingIn(model.state, CHAT).card).toBeNull();
});

it("has the card again once the link is taken out and put back", async () => {
  const { model, shown } = await pasted();
  vi.setSystemTime(Date.now() + 11 * MINUTE);
  dropOld(model, CHAT);
  forget(model, CHAT);
  expect(writingIn(model.state, CHAT).address).toBeNull();
  await read(model, CHAT, LINK);
  expect(shown()).toMatchObject({ title: "Made up" });
});

it("reads the same link again in another chat once one of them has sent it", async () => {
  const { model, shown } = await pasted();
  const other = "0b8e4a52-0000-4000-8000-000000000002";
  await read(model, other, LINK);
  sent(model, other);
  // Its box takes this as a link it hasn't asked about.
  expect(writingIn(model.state, CHAT).address).toBeNull();
  await read(model, CHAT, LINK);
  expect(shown()).toMatchObject({ title: "Made up" });
});

it("keeps a link plain in the chat where that was chosen, whatever another chat sends", async () => {
  const { model, shown } = await pasted();
  keepPlain(model, CHAT, LINK);
  const other = "0b8e4a52-0000-4000-8000-000000000002";
  await read(model, other, LINK);
  sent(model, other);
  await read(model, CHAT, LINK);
  expect(shown()).toBeNull();
});
