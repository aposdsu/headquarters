import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Database } from "../../server/db/index.ts";
import type { ReadResult } from "../../server/links/reader.ts";

// What the daily check makes of answers that leave a file's state unclear, and
// a file in the trash being refused when it's added.

const readUrl = vi.hoisted(() => vi.fn<() => Promise<ReadResult>>());
vi.mock("../../server/links/reader.ts", async (original) => ({
  ...(await original<object>()),
  readUrl,
}));
const { checkLinkedFile, recheckLinkedFile } =
  await import("../../server/links/check.ts");

const google = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubEnv("GOOGLE_API_KEY", "test-key");
  vi.stubGlobal("fetch", google);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const DOC = {
  url: "https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit",
  driveFileId: "1AbCdEfGhIjKlMnOp",
  resourceKey: null,
};
const page = (status: number): ReadResult => ({
  ok: true,
  url: DOC.url,
  status,
  contentType: "text/html",
  body: Buffer.alloc(0),
});

it("leaves a file as it was when the API can't find it and Google's page doesn't answer", async () => {
  google.mockImplementation(async () => new Response("{}", { status: 404 }));
  readUrl.mockResolvedValue(page(503));
  expect(await recheckLinkedFile(DOC)).toEqual({
    opens: "unknown",
    why: "no-answer",
  });
  readUrl.mockResolvedValue(page(404));
  expect(await recheckLinkedFile(DOC)).toEqual({ opens: "no" });
});

it("leaves a link as it was when the safe reader won't open it", async () => {
  readUrl.mockResolvedValue({ ok: false, reason: "refused" });
  expect(
    await recheckLinkedFile({
      url: "https://example.org/a",
      driveFileId: null,
      resourceKey: null,
    }),
  ).toEqual({ opens: "unknown", why: "no-answer" });
  expect(google).not.toHaveBeenCalled();
});

it("refuses to add a file that's in the trash, though its page still opens", async () => {
  google.mockImplementation(async () =>
    Response.json({
      id: DOC.driveFileId,
      name: "Rush week schedule",
      mimeType: "application/vnd.google-apps.document",
      trashed: true,
    }),
  );
  readUrl.mockResolvedValue(page(200));
  // Answered before anything is read from the database.
  const db = {} as Database;
  expect(await checkLinkedFile(db, DOC.url)).toEqual({
    opens: "no",
    why: "not-found",
    file: null,
  });
});
