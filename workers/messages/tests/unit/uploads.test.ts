import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it, vi } from "vitest";
import type { CommandOf } from "../../../../lib/messages/contract.ts";
import { pauseEnds } from "../../../../lib/messages/reset.ts";
import type { Chapter } from "../../src/part.ts";
import {
  countSpace,
  dropUploads,
  newFilesIn,
  spaceUsed,
  triesAfter,
  uploadOf,
} from "../../src/storage.ts";

const CHAT = "0b8e4a52-0000-4000-8000-000000000001";
const ANA = "0b8e4a52-0000-4000-8000-0000000000a1";
const FAILED = "0b8e4a52-0000-4000-8000-0000000000f1";

/** An object that waits for one file of 100 bytes, whose upload failed. */
const withFailed = (
  name: string,
  again: number,
  run: (sql: SqlStorage) => void,
) =>
  runInDurableObject(env.CHAPTER.getByName(name), (_, { storage: { sql } }) => {
    sql.exec(
      `INSERT INTO uploads (id, kind, name, type, size, chat_id, sender_id,
         chat_photo, used, stored, created_at, again)
       VALUES (?, 'file', 'a.pdf', 'application/pdf', 100, ?, ?, 0, 1, 0, 0, ?)`,
      FAILED,
      CHAT,
      ANA,
      again,
    );
    countSpace(sql, 100);
    run(sql);
  });

const attaching = (...insteadOf: (string | undefined)[]) =>
  ({
    chatId: CHAT,
    files: insteadOf.map((id) => ({ insteadOf: id })),
  }) as unknown as CommandOf<"attach">;

it("gives back the room of a failed upload once, however often it's named", () =>
  withFailed("once", 0, (sql) => {
    // Another file's, which has to stay counted.
    countSpace(sql, 1_000);
    const chapter = { sql, later: () => {} } as unknown as Chapter;
    const failed = uploadOf(sql, FAILED)!;
    dropUploads(chapter, [failed, failed]);
    dropUploads(chapter, [failed]);
    expect(spaceUsed(sql)).toBe(1_000);
  }));

it("counts one file as tried again for each failed upload, and the rest as new", () =>
  withFailed("each", 0, (sql) => {
    expect(newFilesIn(sql, ANA, attaching(FAILED))).toBe(0);
    expect(newFilesIn(sql, ANA, attaching(FAILED, FAILED, undefined))).toBe(2);
  }));

it("counts a file again once it has been tried again 3 times", () =>
  withFailed("tries", 3, (sql) => {
    expect(newFilesIn(sql, ANA, attaching(FAILED))).toBe(1);
    const failed = uploadOf(sql, FAILED)!;
    // Then it has as many tries as a new one.
    expect(triesAfter(failed)).toBe(0);
    expect(triesAfter({ ...failed, again: 2 })).toBe(3);
  }));

it("pauses messages when an upload meets the day's limit", () =>
  runInDurableObject(
    env.CHAPTER.getByName("limit"),
    async (object, { storage: { sql } }) => {
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const exec = sql.exec;
      Object.defineProperty(sql, "exec", {
        configurable: true,
        value: (query: string, ...values: unknown[]) => {
          if (query.startsWith("UPDATE uploads"))
            throw new Error(
              "Exceeded allowed rows written in Durable Objects free tier.",
            );
          return exec.call(sql, query, ...values);
        },
      });
      // The service works out the same end from its own reading of the clock.
      vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
      try {
        const paused = { pausedUntil: pauseEnds(Date.now()) };
        expect(await object.upload("takes", FAILED, "full")).toEqual(paused);
        expect(await object.status()).toBe(paused.pausedUntil);
      } finally {
        Reflect.deleteProperty(sql, "exec");
        errors.mockRestore();
        vi.useRealTimers();
      }
    },
  ));
