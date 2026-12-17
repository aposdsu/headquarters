// Helpers for the Stored files specs. Not a test file.
//
// Stored files, unrecorded files and the backups table are shared by the whole
// run, so every test names its files after a tag of its own (the tag is in the
// file's key, name or event title), finds its rows by searching for the tag, and
// takes its rows away when it ends.
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "@playwright/test";
import { getDb } from "../../server/db/index.ts";
import {
  eventFiles,
  events,
  storedFiles,
  unrecordedFiles,
} from "../../server/db/schema.ts";
import { signUpload } from "../../server/storage/client.ts";
import { r2URL } from "../support/ports";
import { expect } from "../support/test";
import { click } from "./shell-helpers";

export const tag = () => randomUUID().slice(0, 8);
export const KB = 1024;
/** 2030-03-02 is a Saturday; noon in the Pacific, so the day reads the same in the US. */
export const EVENT_START = new Date("2030-03-02T20:00:00Z");
export const eventLabel = (title: string) => `${title}, Sat, Mar 2`;

export const main = (page: Page) => page.getByRole("main");

/** A file's row: a table row on desktop, a list row on phones. */
export const entry = (page: Page, text: string | RegExp): Locator =>
  main(page)
    .getByRole("row")
    .or(main(page).getByRole("listitem"))
    .filter({ hasText: text })
    .first();

/** Every row of the table that holds the text, in the order shown. */
export const entries = (page: Page, text: string | RegExp): Locator =>
  main(page)
    .getByRole("row")
    .or(main(page).getByRole("listitem"))
    .filter({ hasText: text });

export const rowMenu = (row: Locator) =>
  row.getByRole("button", { name: /^(More|Actions)|…/ }).first();

export const search = (page: Page) =>
  page.getByRole("searchbox", { name: /^Search/ }).first();

/** Opens the page as the system admin already signed in, narrowed to a tag. */
export async function openFiles(page: Page, find?: string, query = "") {
  await page.goto(`/system/files${query}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Stored files" }),
  ).toBeVisible();
  if (find) {
    await search(page).fill(find);
    await expect(entries(page, find).first()).toBeVisible();
  }
}

/** Chooses an option of a select or a combobox, by its label. */
export async function pick(page: Page, field: string, option: RegExp | string) {
  const control = page.getByRole("combobox", { name: field });
  if ((await control.evaluate((el) => el.tagName)) === "SELECT") {
    await control.selectOption({
      label:
        typeof option === "string"
          ? option
          : (await control.locator("option").allInnerTexts())
              .find((o) => option.test(o.trim()))!
              .trim(),
    });
    return;
  }
  await click(control);
  await click(page.getByRole("option", { name: option }));
}

/** What is in R2 now (the fake's own list of keys). */
export async function r2Keys(): Promise<string[]> {
  return (await (await fetch(`${r2URL}/__fake/keys`)).json()) as string[];
}

/** Puts an object in the fake R2 the way the app's own signed link allows. */
export async function putObject(key: string, size: number, type: string) {
  const { url } = await signUpload(key, size, type);
  const res = await fetch(url, {
    method: "PUT",
    headers: { "content-type": type },
    body: new Uint8Array(size).fill(7),
  });
  expect(res.status).toBe(200);
}

type FileOver = Partial<typeof storedFiles.$inferInsert>;

/** A confirmed stored file, with its object in R2 unless `object` is false. */
export async function seedFile(
  t: string,
  kind: string,
  over: FileOver & { object?: boolean } = {},
) {
  const { object = true, ...rest } = over;
  const key = rest.key ?? `e2e-stored-files-${t}/${kind}-${randomUUID()}`;
  const size = rest.size ?? 10 * KB;
  const contentType = rest.contentType ?? "image/png";
  if (object) await putObject(key, size, contentType);
  const [row] = await getDb()
    .insert(storedFiles)
    .values({
      kind,
      bucket: "hq-e2e-private",
      belongsToType: "event",
      belongsToId: "none",
      confirmedAt: new Date(),
      ...rest,
      key,
      size,
      contentType,
    })
    .returning({ id: storedFiles.id, key: storedFiles.key });
  return row!;
}

export async function seedEvent(title: string) {
  const [row] = await getDb()
    .insert(events)
    .values({
      title,
      startsAt: EVENT_START,
      endsAt: new Date(EVENT_START.getTime() + 2 * 3600_000),
    })
    .returning({ id: events.id });
  return row!.id;
}

/** An uploaded file on an event, named `name`. */
export async function seedEventFile(
  t: string,
  eventId: string,
  name: string,
  over: FileOver & { object?: boolean } = {},
) {
  const file = await seedFile(t, "event-file", {
    belongsToId: eventId,
    contentType: "application/pdf",
    ...over,
  });
  await getDb()
    .insert(eventFiles)
    .values({ eventId, storedFileId: file.id, name });
  return file;
}

/** Puts a key in the daily check's list of files with no record, with its object. */
export async function seedUnrecorded(key: string, size = 4 * KB) {
  await putObject(key, size, "image/png");
  await getDb()
    .insert(unrecordedFiles)
    .values({ key, bucket: "hq-e2e-private" });
}

/** Takes away what a test seeded under its tag. */
export async function tidy(t: string) {
  const { $client } = getDb();
  await $client.query(
    "delete from event_files where stored_file_id in (select id from stored_files where key like $1)",
    [`%${t}%`],
  );
  await $client.query("delete from stored_files where key like $1", [`%${t}%`]);
  await $client.query("delete from unrecorded_files where key like $1", [
    `%${t}%`,
  ]);
}
