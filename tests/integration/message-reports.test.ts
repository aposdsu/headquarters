import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reportMessage } from "@/server/actions/message-reports.ts";
import {
  accounts,
  chatMembers,
  chats,
  featureSwitches,
  members,
  messageReports,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createTestDb } from "../support/db.ts";

// Saving a report whatever the message holds, and without its words ever
// reaching an error. The service's answer is this test's own.

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  vi.stubEnv("APP_SWITCHES", undefined);
  vi.stubEnv("MESSAGES_URL", "https://messages.test");
  vi.stubEnv("MESSAGES_SECRET", "made-up-messages-secret-for-this-test-only");
  t = await createTestDb();
  await t.db
    .insert(featureSwitches)
    .values({ name: "messages", state: "everyone" });
  clearSwitchCache();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  clearSwitchCache();
  await t.close();
});

async function person(firstName: string) {
  const email = `${firstName.toLowerCase()}@example.test`;
  const id = randomUUID();
  await t.db.insert(accounts).values({ id, name: firstName, email });
  const [member] = await t.db
    .insert(members)
    .values({ firstName, lastName: "Stone", email, accountId: id })
    .returning({ id: members.id });
  return member!.id;
}

/** Reports a message saying this. */
async function reportSaying(text: string, note?: string) {
  const [reporter, writer] = [await person("Zoe"), await person("Ryan")];
  const chatId = randomUUID();
  await t.db.insert(chats).values({
    id: chatId,
    kind: "direct",
    peopleKey: "made-up",
    startedByMemberId: writer,
  });
  await t.db.insert(chatMembers).values(
    [reporter, writer].map((memberId) => ({
      chatId,
      memberId,
      seesFrom: new Date(0),
    })),
  );
  const messageId = randomUUID();
  vi.stubGlobal("fetch", async () =>
    Response.json({
      found: true,
      messages: [
        {
          id: messageId,
          from: writer,
          at: 1,
          text,
          earlier: [{ text, until: 2 }],
          gone: null,
          eventId: null,
          poll: null,
          files: [],
        },
      ],
    }),
  );
  return reportMessage(
    t.db,
    { memberId: reporter },
    { id: randomUUID(), chatId, messageId, reason: "other", note },
  );
}

it("keeps a message whose characters the database can't store", async () => {
  const result = await reportSaying("Bad\0 words \ud83d here 🎉", "See\0 this");
  expect(result).toMatchObject({ ok: true });
  const [saved] = await t.db.select().from(messageReports);
  expect(saved!.messages[0]).toMatchObject({
    text: "Bad\ufffd words \ufffd here 🎉",
    earlier: [{ text: "Bad\ufffd words \ufffd here 🎉" }],
  });
  expect(saved!.note).toBe("See\ufffd this");
});

it("fails without repeating the message or the note", async () => {
  await t.db.execute(
    sql`alter table message_reports add constraint made_up check (reason <> 'other')`,
  );
  const error = await reportSaying("Gloopwords", "Zindlenote").then(
    () => null,
    (thrown: Error) => thrown,
  );
  expect(error).toBeInstanceOf(Error);
  expect(`${error!.stack} ${JSON.stringify(error!.cause)}`).not.toMatch(
    /Gloopwords|Zindlenote/,
  );
});
