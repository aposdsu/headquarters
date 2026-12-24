// Taking back a pin: what it took the place of is pinned again, unless it's gone
// or someone has pinned another since.
import { afterEach, beforeEach, expect, it } from "vitest";
import { callPath } from "../../../../lib/messages/contract.ts";
import { signCall } from "../../../../lib/messages/sign.ts";
import { deletion, done } from "../acceptance/changing.ts";
import {
  begin,
  chatOf,
  end,
  newChat,
  openChat,
  putChat,
  say,
  seat,
  startClock,
  tick,
} from "../acceptance/helpers.ts";
import {
  connect,
  inObject,
  person,
  putMember,
  request,
  SECRETS,
  signed,
  uuid,
  type Tab,
} from "../acceptance/service.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(end);

async function pin(
  tab: Tab,
  chatId: string,
  messageId: string | null,
  takes: { undo?: true; again?: true } = {},
) {
  tick();
  const requestId = uuid();
  expect(
    await tab.ask({
      type: "pin",
      requestId,
      chatId,
      messageId,
      ...takes,
    }),
  ).toEqual({ type: "done", requestId });
}

/** What someone is shown as pinned, and the gray lines about pinning. */
async function seen(tab: Tab, chatId: string) {
  const { chat, items } = await openChat(tab, chatId);
  return {
    pinned: chat.pinned?.messageId ?? null,
    lines: items.flatMap((item) =>
      item.kind === "line" ? [item.line.what] : [],
    ),
  };
}

const kept = (chatId: string) =>
  inObject((state) =>
    state.storage.sql
      .exec<{ pinned_message: string | null; replaced_pin: string | null }>(
        "SELECT pinned_message, replaced_pin FROM chats WHERE id = ?",
        chatId,
      )
      .one(),
  );

async function scene() {
  const [ana, ben] = [person("Made Up Ana"), person("Made Up Ben")];
  const chatId = await newChat([ana, ben]);
  const [a, b] = [await connect(ana), await connect(ben)];
  const first = await say(a, chatId, "First");
  const second = await say(a, chatId, "Second");
  const third = await say(a, chatId, "Third");
  return { ana, ben, chatId, a, b, first, second, third };
}

it("pins again what it took the place of, once", async () => {
  const { chatId, a, b, first, second } = await scene();
  await pin(a, chatId, first.id);
  await pin(b, chatId, second.id);
  await pin(b, chatId, second.id, { undo: true });
  const back = {
    pinned: first.id,
    lines: ["pinned", "pinned", "unpinned"],
  };
  expect(await seen(a, chatId)).toEqual(back);
  await pin(b, chatId, second.id, { undo: true });
  expect(await seen(a, chatId)).toEqual(back);
  // That was the first one of all, so nothing is under it.
  await pin(a, chatId, first.id, { undo: true });
  expect((await seen(a, chatId)).pinned).toBeNull();
});

it("leaves one that someone else pinned meanwhile", async () => {
  const { chatId, a, b, first, second, third } = await scene();
  await pin(a, chatId, first.id);
  await pin(b, chatId, second.id);
  await pin(a, chatId, third.id);
  await pin(b, chatId, second.id, { undo: true });
  expect(await seen(b, chatId)).toEqual({
    pinned: third.id,
    lines: ["pinned", "pinned", "pinned"],
  });
});

it("pins again what was unpinned, unless someone pinned another since", async () => {
  const { chatId, a, b, first, second } = await scene();
  await pin(a, chatId, first.id);
  await pin(a, chatId, null);
  await pin(a, chatId, first.id, { again: true });
  expect((await seen(a, chatId)).pinned).toBe(first.id);
  await pin(a, chatId, null);
  await pin(b, chatId, second.id);
  await pin(a, chatId, first.id, { again: true });
  expect(await seen(b, chatId)).toEqual({
    pinned: second.id,
    lines: ["pinned", "unpinned", "pinned", "unpinned", "pinned"],
  });
});

it("never pins again what was unpinned before", async () => {
  const { chatId, a, first, second } = await scene();
  await pin(a, chatId, first.id);
  await pin(a, chatId, null);
  await pin(a, chatId, second.id);
  await pin(a, chatId, second.id, { undo: true });
  expect((await seen(a, chatId)).pinned).toBeNull();
});

it("pins nothing when the earlier one was deleted since", async () => {
  const { chatId, a, b, first, second } = await scene();
  await pin(a, chatId, first.id);
  await pin(b, chatId, second.id);
  await done(a, deletion(chatId, first.id));
  expect(await kept(chatId)).toEqual({
    pinned_message: second.id,
    replaced_pin: null,
  });
  await pin(b, chatId, second.id, { undo: true });
  expect(await seen(b, chatId)).toEqual({
    pinned: null,
    lines: ["pinned", "pinned", "unpinned"],
  });
});

it("tells someone who can't read the earlier one nothing of it", async () => {
  const { ana, ben, chatId, a, first } = await scene();
  const cam = person("Made Up Cam");
  await putMember(cam);
  await pin(a, chatId, first.id);
  tick();
  const added = { periods: [{ from: Date.now(), until: null }] };
  await putChat(
    chatId,
    chatOf([seat(ana), seat(ben), seat(cam, added)], { version: 2 }),
  );
  const c = await connect(cam);
  tick();
  const theirs = await say(a, chatId, "After Cam came");
  await pin(c, chatId, theirs.id);
  await pin(c, chatId, theirs.id, { undo: true });
  expect(await seen(c, chatId)).toEqual({
    pinned: null,
    lines: ["pinned", "unpinned"],
  });
  expect(JSON.stringify(c.events)).not.toContain(first.id);
  expect((await seen(a, chatId)).pinned).toBe(first.id);
});

it("forgets an earlier one that a restore couldn't bring back", async () => {
  const { ana, ben, chatId, a, b, first, second } = await scene();
  await pin(a, chatId, first.id);
  await pin(b, chatId, second.id);
  // Lost, which is no deletion.
  await inObject(
    (state) =>
      void state.storage.sql.exec(
        "DELETE FROM messages WHERE id = ?",
        first.id,
      ),
  );
  const run = uuid();
  const call = async (
    name: "restore-start" | "restore-finish",
    body: object,
  ) => {
    const path = callPath(name, chatId);
    const text = JSON.stringify({ run, ...body });
    const headers = await signCall(
      SECRETS,
      { method: "POST", path, body: text },
      Date.now(),
      "restore",
    );
    expect((await request("POST", path, text, headers)).status).toBe(200);
  };
  await call("restore-start", { restoredTo: null, newest: second.n });
  await call("restore-finish", { opensWith: "asked" });
  const state = chatOf([seat(ana), seat(ben)]);
  await signed("PUT", callPath("chat", chatId), {
    state,
    lines: [],
    restored: run,
  });
  expect(await kept(chatId)).toEqual({
    pinned_message: second.id,
    replaced_pin: null,
  });
});

it("shows the pin to someone who blocked its writer in a one-to-one, as the message itself is, and not in a group", async () => {
  const [ana, ben] = [person("Made Up Ana"), person("Made Up Ben")];
  const states = { [ben.memberId]: { blocked: [ana.memberId] } };
  for (const [kind, state] of [
    ["direct", "shown"],
    ["group", "blocked"],
  ] as const) {
    const chatId = await newChat(
      [ana, ben],
      { kind, ...(kind === "direct" && { name: null }) },
      kind === "direct" ? {} : states,
    );
    const [a, b] = [await connect(ana), await connect(ben)];
    const said = await say(a, chatId, "Before the block");
    await pin(a, chatId, said.id);
    await putMember(ben, { ...states[ben.memberId], version: 2 });
    const { chat } = await openChat(b, chatId);
    expect(chat.pinned?.state, kind).toBe(state);
  }
});
