// What happens to photos and files afterwards: a deleted message's addresses
// stop at once and its files are erased 14 days later, retention and a deleted
// account take them, a stored file with no record goes, a report keeps copies
// of its own, and a restore brings back what the bucket still has.
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callPath, readAnswer } from "../../../../lib/messages/contract.ts";
import { RESTORED_TABLES } from "../../../../lib/messages/parts/restore.ts";
import { signCall } from "../../../../lib/messages/sign.ts";
import {
  connect,
  inObject,
  person,
  request,
  SECRETS,
  signed,
  uuid,
} from "./service.ts";
import {
  begin,
  chatOf,
  end,
  HOUR,
  newChat,
  openChat,
  seat,
  startClock,
  startClockNow,
  tick,
} from "./helpers.ts";
import { deletion, done } from "./changing.ts";
import {
  DAY,
  days,
  due,
  expectNo,
  expectShows,
  file,
  keyOf,
  keys,
  linksFor,
  messageOf,
  pdf,
  photo,
  sending,
  sendTo,
  share,
  show,
  upload,
} from "./uploading.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(end);

async function two() {
  const ana = person("Made Up Ana");
  const ben = person("Made Up Ben");
  const chatId = await newChat([ana, ben]);
  return { ana, ben, chatId, a: await connect(ana), b: await connect(ben) };
}

/** A signed call with no body, or with one. */
async function call(
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
): Promise<unknown> {
  const response = await signed(method, path, body);
  const text = await response.text();
  expect(response.status, `${method} ${path}: ${text}`).toBe(200);
  return JSON.parse(text);
}

describe("A deleted or removed message's files", () => {
  for (const how of ["deleted", "removed"] as const) {
    it(`Confirm once a message is ${how} its files' addresses stop at once, its upload address stores nothing, and the files are erased after 14 days`, async () => {
      const { chatId, a, b } = await two();
      const one = photo();
      const places = await upload(a, chatId, [one]);
      tick();
      const command = sending(chatId, [one.id]);
      expect(await a.ask(command)).toMatchObject({ type: "sent" });
      const [{ addresses }] = await linksFor(b, chatId, [one.id]);

      tick();
      if (how === "deleted") {
        await done(a, deletion(chatId, command.messageId));
      } else {
        expect(
          await call("POST", callPath("remove-reported", chatId), {
            reportId: uuid(),
            messageId: command.messageId,
          }),
        ).toEqual({ removed: true });
      }

      for (const address of [
        addresses!.full,
        addresses!.small!,
        addresses!.download,
      ]) {
        await expectNo(await show(address), "straight after");
      }
      await expectNo(
        await sendTo(places[0]!.put, one.bytes, "image/jpeg"),
        "the upload address, still within its 10 minutes",
      );
      expect(await keys()).not.toContain(keyOf(addresses!.full));
      expect(await linksFor(b, chatId, [one.id])).toEqual([
        { id: one.id, addresses: null },
      ]);
      expect((await messageOf(b, chatId, command.messageId)).files).toEqual([]);

      await days(12);
      expect(await keys(), "kept for now").toHaveLength(2);
      await days(3);
      expect(await keys()).toEqual([]);
    });
  }
});

describe("Erasing", () => {
  it("Confirm a message's files are erased with it at 12 months", async () => {
    const { chatId, a } = await two();
    await share(a, chatId, [photo(), file()]);
    a.socket.close(1000);

    tick(367 * 24 * 60 * 60_000);
    await days(3);
    expect(await keys()).toEqual([]);
  });

  it("Confirm erasing an account erases every file that member added and no one else's, and erasing a chat erases its files", async () => {
    const { ana, chatId, a, b } = await two();
    const sent = photo();
    const deletedToo = file();
    const unsent = file();
    const kept = file();
    await share(a, chatId, [sent]);
    const gone = await share(a, chatId, [deletedToo]);
    await done(a, deletion(chatId, gone));
    await upload(a, chatId, [unsent]);
    await share(b, chatId, [kept]);
    const [{ addresses }] = await linksFor(b, chatId, [sent.id]);

    let finished = false;
    for (let i = 0; i < 50 && !finished; i += 1) {
      ({ done: finished } = (await call(
        "DELETE",
        callPath("delete-member", ana.memberId),
      )) as { done: boolean });
    }
    expect(finished).toBe(true);
    await expectNo(await show(addresses!.full), "an erased photo");
    expect(await keys()).toEqual([`c/${chatId}/${kept.id}`]);

    await call("DELETE", callPath("delete-chat", chatId));
    await due();
    expect(await keys()).toEqual([]);
  });

  it("Confirm a stored file with no record is deleted once it's over a day old, and one that's sent is kept", async () => {
    const { chatId, a } = await two();
    const wanted = file();
    await share(a, chatId, [wanted]);
    await env.FILES.put(`c/${chatId}/${uuid()}`, pdf());
    await env.FILES.put(`k/c/${uuid()}/${uuid()}`, pdf());

    await days(3);
    expect(await keys()).toEqual([`c/${chatId}/${wanted.id}`]);
  });

  it("Confirm a stored file with no record is kept by the daily count while it's under a day old, and deleted by the next one after that", async () => {
    // The bucket stamps a file with the real time, so the clock starts from it.
    vi.useRealTimers();
    startClockNow();
    const stray = `c/${uuid()}/${uuid()}`;
    await env.FILES.put(stray, pdf());
    // Brings the daily count to now, so each run happens at the age wanted.
    const countNow = async () => {
      await inObject((state) => {
        state.storage.sql.exec(
          "UPDATE due SET at = ? WHERE kind = ?",
          Date.now(),
          "count-files",
        );
      });
      await due();
    };

    tick(HOUR);
    await countNow();
    expect(await keys(), "under a day old").toEqual([stray]);

    tick(DAY);
    await countNow();
    expect(await keys(), "over a day old").toEqual([]);
  });
});

describe("A report's copies", () => {
  it("Confirm a report keeps its own copies of a message's photos and files, though the message is deleted, until the report is deleted", async () => {
    const { ben, chatId, a } = await two();
    const sent = [photo(), file()];
    const messageId = await share(a, chatId, sent);
    const reportId = uuid();
    const report = (await call("POST", callPath("report", chatId), {
      reportId,
      messageId,
      reporterId: ben.memberId,
    })) as { messages: { files: unknown[] }[] };
    expect(report.messages.at(-1)!.files).toEqual(
      sent.map((one) => ({
        id: one.id,
        name: one.asked.name,
        type: one.asked.type,
        size: one.bytes.length,
      })),
    );
    // Deleted before the service has had any time to copy.
    await done(a, deletion(chatId, messageId));
    a.socket.close(1000);
    await days(16);

    expect(await call("GET", callPath("reports"))).toEqual({
      reportIds: [reportId],
    });
    const asked = { fileIds: sent.map((one) => one.id) };
    type Answer = {
      files: {
        id: string;
        addresses: { full: string; small: string | null } | null;
      }[];
    };
    const answer = await call(
      "POST",
      callPath("report-links", reportId),
      asked,
    );
    expect(readAnswer("report-links", JSON.stringify(answer)).ok).toBe(true);
    const { files } = answer as Answer;
    for (const one of sent) {
      const { addresses } = files.find((f) => f.id === one.id)!;
      expect(keyOf(addresses!.full)).toBe(`r/${reportId}/${one.id}`);
      await expectShows(addresses!.full, one.bytes);
      if (one.small) await expectShows(addresses!.small!, one.small);
    }
    const other = (await call(
      "POST",
      callPath("report-links", uuid()),
      asked,
    )) as Answer;
    expect(other.files.map((f) => f.addresses)).toEqual([null, null]);

    const { full } = files[0]!.addresses!;
    await call("DELETE", callPath("delete-report", reportId));
    await due();
    await expectNo(await show(full), "after the report is deleted");
    expect(await keys()).toEqual([]);
    expect(await call("GET", callPath("reports"))).toEqual({ reportIds: [] });
  });
});

describe("A restored chat", () => {
  async function restoreCall(
    name: "restore-start" | "restore-rows" | "restore-finish",
    chatId: string,
    body: unknown,
  ) {
    const path = callPath(name, chatId);
    const text = JSON.stringify(body);
    const headers = await signCall(
      SECRETS,
      { method: "POST", path, body: text },
      Date.now(),
      "restore",
    );
    const response = await request("POST", path, text, headers);
    expect(response.status, await response.text()).toBe(200);
  }

  it("Confirm a restore brings a lost message back with its files, and one the bucket has lost shows as no longer available", async () => {
    const { ana, ben, chatId, a } = await two();
    const there = photo();
    const lost = file();
    const messageId = await share(a, chatId, [there, lost]);
    const copy = await inObject((state) =>
      RESTORED_TABLES.flatMap((table) => {
        const found = state.storage.sql
          .exec<Record<string, string | number | null>>(
            `SELECT * FROM ${table} WHERE ${table === "chats" ? "id" : "chat_id"} = ?`,
            chatId,
          )
          .toArray();
        if (found.length === 0) return [];
        const columns = Object.keys(found[0]!);
        const rows = found.map((row) => columns.map((c) => row[c]!));
        return [{ table, columns, rows }];
      }),
    );
    await inObject((state) => {
      state.storage.sql.exec("DELETE FROM messages WHERE id = ?", messageId);
      state.storage.sql.exec("DELETE FROM files WHERE chat_id = ?", chatId);
    });
    await env.FILES.delete(`c/${chatId}/${lost.id}`);

    const run = uuid();
    await restoreCall("restore-start", chatId, {
      run,
      restoredTo: Date.now(),
      newest: 1,
    });
    for (const rows of copy) {
      await restoreCall("restore-rows", chatId, { run, ...rows });
    }
    await restoreCall("restore-finish", chatId, { run, opensWith: "asked" });
    const opening = await signed("PUT", callPath("chat", chatId), {
      state: chatOf([seat(ana), seat(ben)]),
      lines: [],
      restored: run,
    });
    expect(opening.status).toBe(200);

    const tab = await connect(ben);
    await openChat(tab, chatId);
    const { files } = await messageOf(tab, chatId, messageId);
    expect(files.map((f) => f.id)).toEqual([there.id, lost.id]);
    await expectShows(files[0]!.addresses!.full, there.bytes);
    expect(files[1]!.addresses).toBeNull();
  });
});
