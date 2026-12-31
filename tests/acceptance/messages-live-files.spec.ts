// Photos and files between two signed-in members, each with a browser of their
// own, against the messages service running beside HQ. The pictures are made
// here, so there's no file in the repository to keep.
import type { JSHandle, Locator, Page } from "@playwright/test";
import { sql, type SQL } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { CHAPTER_START } from "../../lib/messages/may";
import { checkAccessibility, expect, test } from "../support/test";
import {
  box,
  browserFor,
  closeBrowsers,
  gate,
  liveChat,
  liveMember,
  log,
  openChat,
  said,
  send,
  startsWith,
  tellChat,
} from "./messages-live-helpers";
import { getDb } from "../../server/db";
import { chatMembers, chats } from "../../server/db/schema";
import { signIn } from "../support/auth";
import { SEEDED, click, isPhone, needsDatabase, shot } from "./shell-helpers";

needsDatabase();
// A control that never comes fails where it's waited for, not at the test's end.
test.use({ actionTimeout: 20_000 });
test.beforeEach(() => test.setTimeout(150_000));
test.afterEach(closeBrowsers);

const MB = 1024 * 1024;
const PLUS = "Add photos, a file, an event or a poll";

// ---- Made-up files ----

type Chosen = { name: string; mimeType: string; buffer: Buffer };

/** A real picture, drawn by the browser. */
async function picture(
  page: Page,
  type: "image/jpeg" | "image/webp",
  name: string,
): Promise<Chosen> {
  const data = await page.evaluate((mime) => {
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 48;
    const draw = canvas.getContext("2d")!;
    draw.fillStyle = "#0033ab";
    draw.fillRect(0, 0, 64, 48);
    draw.fillStyle = "#f7b512";
    draw.fillRect(8, 8, 24, 24);
    return canvas.toDataURL(mime).split(",")[1]!;
  }, type);
  return { name, mimeType: type, buffer: Buffer.from(data, "base64") };
}

/** The same JPEG as a phone would save it, with where it was taken. */
function withLocation(jpeg: Chosen): Chosen {
  const tiff = Buffer.alloc(80);
  const entry = (at: number, tag: number, type: number, count: number) => {
    tiff.writeUInt16LE(tag, at);
    tiff.writeUInt16LE(type, at + 2);
    tiff.writeUInt32LE(count, at + 4);
  };
  tiff.write("II*\0", 0, "latin1");
  tiff.writeUInt32LE(8, 4);
  // The first directory points to the location's own.
  tiff.writeUInt16LE(1, 8);
  entry(10, 0x8825, 4, 1);
  tiff.writeUInt32LE(26, 18);
  tiff.writeUInt16LE(2, 26);
  entry(28, 1, 2, 2);
  tiff.write("N\0", 36, "latin1");
  entry(40, 2, 5, 3);
  tiff.writeUInt32LE(56, 48);
  [37, 1, 48, 1, 30, 1].forEach((n, i) => tiff.writeUInt32LE(n, 56 + i * 4));
  const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(body.length + 2, 2);
  return {
    ...jpeg,
    buffer: Buffer.concat([
      jpeg.buffer.subarray(0, 2),
      head,
      body,
      jpeg.buffer.subarray(2),
    ]),
  };
}

const pdfFile = (name = "notes.pdf", size = 0): Chosen => ({
  name,
  mimeType: "application/pdf",
  buffer: Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"),
    Buffer.alloc(size),
  ]),
});

const wordFile: Chosen = {
  name: "plan.docx",
  mimeType:
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  buffer: Buffer.from("PK\x03\x04 made up", "latin1"),
};

const query = async <T>(text: SQL) =>
  ((await getDb().execute(text)) as unknown as { rows: T[] }).rows;

/**
 * A chapter chat of these two, the first its group admin, with who may add as
 * given. It's written straight in: who a chapter chat is for isn't what's
 * tested here.
 */
async function chapterChat(
  people: { id: string }[],
  add: "everyone" | "admins",
) {
  const id = randomUUID();
  const name = `Chapter ${id.slice(0, 8)}`;
  await getDb()
    .insert(chats)
    .values({
      id,
      kind: "chapter",
      name,
      permissions: { ...CHAPTER_START, add },
      startedByMemberId: people[0]!.id,
    });
  await getDb()
    .insert(chatMembers)
    .values(
      people.map((one, i) => ({
        chatId: id,
        memberId: one.id,
        joinedAt: new Date(),
        seesFrom: new Date(),
        isAdmin: i === 0,
      })),
    );
  await tellChat(id);
  return { id, groupName: name };
}

/**
 * Drags a file over part of the page and lets it go. True when the page took
 * both, so the browser can't open the file in the page's place.
 */
const drop = (target: Locator, held: JSHandle<DataTransfer>) =>
  target.evaluate((el, dataTransfer) => {
    const fire = (type: string) =>
      !el.dispatchEvent(
        new DragEvent(type, {
          dataTransfer,
          bubbles: true,
          cancelable: true,
        }),
      );
    fire("dragenter");
    const over = fire("dragover");
    const dropped = fire("drop");
    return over && dropped;
  }, held);

const heldPhoto = (page: Page, chosen: Chosen) =>
  page.evaluateHandle((data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const held = new DataTransfer();
    held.items.add(new File([bytes], "a.jpg", { type: "image/jpeg" }));
    return held;
  }, chosen.buffer.toString("base64"));

// ---- What's on screen ----

/** Chooses files through "Add to your message", as a member does. */
async function add(page: Page, kind: "Photos" | "File", files: Chosen[]) {
  await click(page.getByRole("button", { name: PLUS, exact: true }));
  const sheet = page.getByRole("dialog", { name: "Add to your message" });
  const picker = page.waitForEvent("filechooser");
  await click(sheet.getByRole("button", { name: kind, exact: true }));
  await (await picker).setFiles(files);
}

const sendButton = (page: Page) =>
  page.getByRole("button", { name: "Send", exact: true });
/** The x on each thing waiting above the box. */
const removes = (page: Page) =>
  page.getByRole("button", { name: /^Remove( |$)/ });
const photo = (scope: Page | Locator, k: number, n: number, from: string) =>
  scope.getByRole("button", {
    name: `Photo ${k} of ${n} from ${from}`,
    exact: true,
  });

/** The picture is really there, not only its space. */
async function expectLoaded(tile: Locator) {
  await expect
    .poll(() =>
      tile
        .locator("img")
        .evaluate((el) => (el as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
}

/** How many files the page has started to upload. */
function uploads(page: Page) {
  const sent: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().includes("/v1/files/")) {
      sent.push(request.url());
    }
  });
  return sent;
}

async function sendAttached(page: Page) {
  // Enabled only once every upload has arrived.
  await expect(sendButton(page)).toBeEnabled({ timeout: 20_000 });
  await click(sendButton(page));
  await expect(removes(page)).toHaveCount(0);
  await expect(page.getByText("Sending…")).toHaveCount(0);
}

/**
 * Another member's browser. Once it's signed in, the made-up client address is
 * taken off: no real browser sends one, and the messages service would refuse
 * the upload of one that asked to.
 */
async function signedIn(...args: Parameters<typeof browserFor>) {
  const made = await browserFor(...args);
  await made.context.setExtraHTTPHeaders({});
  return made;
}

async function pair(
  browser: Parameters<typeof browserFor>[0],
  testInfo: Parameters<typeof browserFor>[1],
) {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await signedIn(browser, testInfo, alice);
  const b = await signedIn(browser, testInfo, bob);
  await openChat(a.page, chat.id, bob.name);
  await openChat(b.page, chat.id, alice.name);
  return { alice, bob, chat, a, b };
}

// ---- The tests ----

test("Confirm two photos, a PDF and a Word file are sent, seen by the other member, and open or download", async ({
  browser,
}, testInfo) => {
  const { alice, a, b } = await pair(browser, testInfo);
  await add(a.page, "Photos", [
    await picture(a.page, "image/jpeg", "one.jpg"),
    await picture(a.page, "image/webp", "two.webp"),
  ]);
  await add(a.page, "File", [pdfFile()]);
  await expect(removes(a.page)).toHaveCount(3);
  await shot(a.page, testInfo, "messages-files-waiting");
  await checkAccessibility(a.page);
  await sendAttached(a.page);
  await add(a.page, "File", [wordFile]);
  await sendAttached(a.page);

  for (const k of [1, 2]) {
    await expectLoaded(photo(log(b.page), k, 2, alice.name));
  }
  await expect(log(b.page)).toContainText("notes.pdf");
  await expect(log(b.page)).toContainText(/PDF · \d/);
  await shot(b.page, testInfo, "messages-files-received");
  await checkAccessibility(b.page);

  const tile = (name: string) =>
    log(b.page)
      .getByRole("button", { name: new RegExp(name.replace(".", "\\.")) })
      .or(
        log(b.page).getByRole("link", {
          name: new RegExp(name.replace(".", "\\.")),
        }),
      );
  const opened = b.context.waitForEvent(
    "request",
    (request) =>
      request.url().includes("/v1/files/") &&
      new URL(request.url()).searchParams.get("type") === "application/pdf",
  );
  await click(tile("notes.pdf"));
  expect(new URL((await opened).url()).searchParams.get("download")).toBeNull();
  await b.page.bringToFront();

  // A browser with no viewer of its own saves the PDF above, so only the Word
  // file's download counts.
  const download = b.page.waitForEvent("download", (one) =>
    one.suggestedFilename().endsWith(".docx"),
  );
  await click(tile("plan.docx"));
  expect((await download).suggestedFilename()).toBe("plan.docx");
  await expect(
    b.page.getByText(/The app doesn.t check files for viruses\./),
  ).toBeVisible();
  await expect(box(b.page, alice.name)).toBeVisible();
});

test("Confirm a photo opens full size, moves between photos and closes, and what's stored has no location", async ({
  browser,
}, testInfo) => {
  const { alice, a, b } = await pair(browser, testInfo);
  const stored: string[] = [];
  b.page.on("request", (request) => {
    if (request.method() === "GET" && request.url().includes("/v1/files/")) {
      stored.push(request.url());
    }
  });
  const taken = withLocation(await picture(a.page, "image/jpeg", "beach.jpg"));
  expect(taken.buffer.includes("Exif")).toBe(true);
  await add(a.page, "Photos", [
    taken,
    await picture(a.page, "image/webp", "two.webp"),
  ]);
  await sendAttached(a.page);

  await click(photo(log(b.page), 1, 2, alice.name));
  const viewer = b.page.getByRole("dialog");
  const count = (k: number) =>
    viewer.getByText(new RegExp(`^${k} of 2\\b`)).first();
  const control = (name: string) =>
    viewer
      .getByRole("button", { name, exact: true })
      .or(viewer.getByRole("link", { name, exact: true }));
  await expect(viewer).toContainText(alice.name);
  await expect(count(1)).toBeVisible();
  await expect(control("Download")).toBeVisible();
  await expect(control("Make the photo bigger")).toBeVisible();
  await shot(b.page, testInfo, "messages-photo-full-size");
  await checkAccessibility(b.page);
  if (!isPhone(b.page)) {
    await click(control("Next photo"));
    await expect(count(2)).toBeVisible();
    await click(control("Previous photo"));
    await expect(count(1)).toBeVisible();
  }

  // The first photo and its small copy, at least.
  await expect
    .poll(() => new Set(stored.map((u) => new URL(u).pathname)).size)
    .toBeGreaterThanOrEqual(2);
  for (const address of stored) {
    const response = await b.page.request.get(address);
    expect(response.headers()["content-type"]).toMatch(/^image\/(webp|jpeg)$/);
    const bytes = await response.body();
    expect(bytes.length).toBeLessThan(5 * MB);
    expect(bytes.includes("Exif"), "no record of where it was taken").toBe(
      false,
    );
  }

  await click(control("Close"));
  await expect(viewer).toHaveCount(0);
  await expect(log(b.page)).toBeVisible();
});

test("Confirm one, three and five photos are laid out as designed and keep their space while they load", async ({
  browser,
}, testInfo) => {
  const { alice, a, b } = await pair(browser, testInfo);
  // The other member's pictures never arrive, so only their space shows.
  await b.page.route(/\/v1\/files\//, () => new Promise<void>(() => undefined));
  const one = await picture(a.page, "image/jpeg", "a.jpg");
  for (const count of [1, 3, 5]) {
    await add(a.page, "Photos", Array(count).fill(one));
    await sendAttached(a.page);
  }

  const sizeOf = async (k: number, n: number) => {
    const tile = photo(log(b.page), k, n, alice.name);
    await expect(tile).toBeAttached();
    await tile.scrollIntoViewIfNeeded();
    return (await tile.boundingBox())!;
  };
  const single = await sizeOf(1, 1);
  expect(single.width).toBeGreaterThan(200);
  expect(single.width).toBeLessThanOrEqual(281);
  expect(single.width / single.height).toBeCloseTo(4 / 3, 1);

  const [wide, left, right] = [
    await sizeOf(1, 3),
    await sizeOf(2, 3),
    await sizeOf(3, 3),
  ];
  expect(wide.width).toBeGreaterThan(left.width * 1.8);
  expect(left.width / left.height).toBeCloseTo(1, 1);
  expect(right.width / right.height).toBeCloseTo(1, 1);

  const fourth = photo(log(b.page), 4, 5, alice.name);
  await expect(fourth).toContainText("+1");
  await expect(photo(log(b.page), 5, 5, alice.name)).toHaveCount(0);
  await shot(b.page, testInfo, "messages-photos-loading");
});

test("Confirm a file over 10 MB, a kind that can't be sent and more than 10 are refused with the words, and one can be taken off", async ({
  browser,
}, testInfo) => {
  const { alice, a, b } = await pair(browser, testInfo);
  const sent = uploads(a.page);

  await add(a.page, "File", [pdfFile("Report.pdf", 14 * MB)]);
  await expect(
    a.page.getByText(/Report\.pdf is 1[45] MB\. Files can be up to 10 MB\./),
  ).toBeVisible();
  await add(a.page, "File", [
    { name: "clip.mov", mimeType: "video/quicktime", buffer: Buffer.from("x") },
  ]);
  await expect(
    a.page.getByText(
      /The app can.t send clip\.mov\. You can send photos, PDFs, and Word, Excel and PowerPoint files\./,
    ),
  ).toBeVisible();
  await expect(removes(a.page)).toHaveCount(0);
  expect(sent).toEqual([]);

  const one = await picture(a.page, "image/jpeg", "a.jpg");
  await add(a.page, "Photos", Array(12).fill(one));
  await expect(
    a.page.getByText("You can send up to 10 at a time, so 2 were left out.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(removes(a.page)).toHaveCount(10);
  await shot(a.page, testInfo, "messages-files-too-many");

  for (let left = 9; left >= 1; left -= 1) {
    await click(removes(a.page).first());
    await expect(removes(a.page)).toHaveCount(left);
  }
  await sendAttached(a.page);
  await expectLoaded(photo(log(b.page), 1, 1, alice.name));
});

test("Confirm Send waits for uploads, and one that fails offers Try again without losing the others", async ({
  browser,
}, testInfo) => {
  const { alice, a, b } = await pair(browser, testInfo);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let failing = true;
  let first: string | null = null;
  await a.page.route(/\/v1\/files\//, async (route) => {
    const request = route.request();
    if (request.method() !== "PUT") return route.continue();
    first ??= request.url();
    if (failing && request.url() === first) {
      await held;
      return route.abort();
    }
    return route.continue();
  });

  await add(a.page, "Photos", [
    await picture(a.page, "image/jpeg", "one.jpg"),
    await picture(a.page, "image/jpeg", "two.jpg"),
  ]);
  await expect(removes(a.page)).toHaveCount(2);
  await expect(sendButton(a.page)).toBeDisabled();

  release();
  await expect(a.page.getByText(/1 photo didn.t upload\./)).toBeVisible();
  await expect(removes(a.page)).toHaveCount(2);
  await shot(a.page, testInfo, "messages-files-failed");
  await checkAccessibility(a.page);

  failing = false;
  await click(a.page.getByRole("button", { name: "Try again", exact: true }));
  await sendAttached(a.page);
  for (const k of [1, 2]) {
    await expectLoaded(photo(log(b.page), k, 2, alice.name));
  }
});

test("Confirm when the space is full or the day's limit is reached the line says so, and text still sends", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await signedIn(browser, testInfo, alice);
  // The service is shared by every spec, so its answer is made up here.
  const service = await gate(a.page);
  let why = "space-full";
  service.loseSent = (command) => {
    if (command.type !== "attach") return false;
    service.say({
      type: "refused",
      requestId: command.requestId,
      why,
      until: Date.now() + 3_600_000,
    });
    return true;
  };
  await openChat(a.page, chat.id, bob.name);
  const one = await picture(a.page, "image/jpeg", "a.jpg");

  await add(a.page, "Photos", [one]);
  await expect(
    a.page.getByText(
      /Photos and files are off for now because the app.s space for them is full\. You can still send text\./,
    ),
  ).toBeVisible();
  why = "files-day-limit";
  await add(a.page, "Photos", [one]);
  await expect(
    a.page.getByText(
      /You.ve reached today.s limit for photos and files\. You can send more after \d{1,2}:\d{2}.[AP]M\./,
    ),
  ).toBeVisible();

  while ((await removes(a.page).count()) > 0) {
    await click(removes(a.page).first());
  }
  await send(a.page, bob.name, "Words still go");
});

test("Confirm photos can be dropped onto a chat or pasted into it", async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("phone"), "Computers only");
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await signedIn(browser, testInfo, alice);
  await openChat(a.page, chat.id, bob.name);
  const chosen = await picture(a.page, "image/jpeg", "a.jpg");
  const transfer = await heldPhoto(a.page, chosen);

  await log(a.page).dispatchEvent("dragenter", { dataTransfer: transfer });
  await log(a.page).dispatchEvent("dragover", { dataTransfer: transfer });
  await expect(
    a.page.getByText("Drop to add to your message", { exact: true }),
  ).toBeVisible();
  await log(a.page).dispatchEvent("drop", { dataTransfer: transfer });
  await expect(removes(a.page)).toHaveCount(1);

  await box(a.page, bob.name).evaluate((el, held) => {
    el.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData: held as DataTransfer,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, transfer);
  await expect(removes(a.page)).toHaveCount(2);
});

test("Confirm a file dropped on a chat while adding is off never opens in HQ's place, and isn't added", async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("phone"), "Computers only");
  const [alice, bob] = [await liveMember(), await liveMember()];
  const direct = await liveChat(alice, bob);
  // Only its group admins add here, and Bob isn't one.
  const chapter = await chapterChat([alice, bob], "admins");
  const b = await signedIn(browser, testInfo, bob);
  const service = await gate(b.page);
  /** `bottom` is the box, or what stands in its place. */
  const dropEverywhere = async (bottom: Locator) => {
    const held = await heldPhoto(
      b.page,
      await picture(b.page, "image/jpeg", "a.jpg"),
    );
    const header = b.page
      .getByRole("button", { name: /about this chat/ })
      .filter({ visible: true });
    for (const [i, part] of [log(b.page), bottom, header].entries()) {
      expect(await drop(part, held), `part ${i} of the chat`).toBe(true);
    }
    await expect(b.page.getByText("Drop to add to your message")).toBeHidden();
    await expect(removes(b.page)).toHaveCount(0);
  };

  await openChat(b.page, chapter.id, chapter.groupName);
  await expect(
    b.page.getByRole("button", { name: PLUS, exact: true }),
  ).toHaveCount(0);
  await dropEverywhere(box(b.page, chapter.groupName));

  await openChat(b.page, direct.id, alice.name);
  service.say({ type: "paused", until: Date.now() + 3_600_000 });
  service.refuse();
  await service.drop(4005);
  const paused = b.page
    .getByRole("region", { name: "Chat", exact: true })
    .getByText(/Messages are paused until .* What you typed is kept\./);
  await expect(paused).toBeVisible();
  await dropEverywhere(paused);
});

test("Confirm a deleted message's photo says it's no longer available to someone who has it open", async ({
  browser,
}, testInfo) => {
  const { alice, bob, a, b } = await pair(browser, testInfo);
  const words = "Look at this pier";
  await add(a.page, "Photos", [await picture(a.page, "image/jpeg", "a.jpg")]);
  await box(a.page, bob.name).fill(words);
  await sendAttached(a.page);
  await expect(said(b.page, words)).toBeVisible();
  await click(photo(log(b.page), 1, 1, alice.name));
  await expect(b.page.getByRole("dialog")).toBeVisible();

  const mine = said(a.page, words);
  if (isPhone(a.page)) {
    const touches = await a.context.newCDPSession(a.page);
    const at = (await mine.boundingBox())!;
    await touches.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: at.x + 12, y: at.y + at.height / 2 }],
    });
    await expect(
      a.page.getByRole("menuitem", { name: "Delete", exact: true }),
    ).toBeVisible();
    await touches.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  } else {
    await mine.click({ button: "right" });
  }
  await click(a.page.getByRole("menuitem", { name: "Delete", exact: true }));
  await click(
    a.page
      .getByRole("dialog")
      .getByRole("button", { name: "Delete message", exact: true }),
  );

  await expect(
    b.page.getByText("This photo is no longer available."),
  ).toBeVisible();
  await shot(b.page, testInfo, "messages-photo-gone");
});

test("Confirm a photo whose file was erased since says it's no longer available in the chat, and can't be opened", async ({
  browser,
}, testInfo) => {
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await signedIn(browser, testInfo, alice);
  const b = await signedIn(browser, testInfo, bob);
  // The service has no way yet to erase a file under a live chat, so Bob's page
  // is told what it says of a photo that was: no addresses.
  const service = await gate(b.page);
  let erased = 0;
  const erase = (value: unknown): boolean => {
    if (Array.isArray(value)) return value.map(erase).includes(true);
    if (value === null || typeof value !== "object") return false;
    const object = value as Record<string, unknown>;
    let changed = false;
    if (object.kind === "photo" && object.addresses) {
      object.addresses = null;
      changed = true;
    }
    for (const inner of Object.values(object))
      changed = erase(inner) || changed;
    return changed;
  };
  service.lose = (frame) => {
    if (!erase(frame)) return false;
    erased += 1;
    service.say(frame);
    return true;
  };
  await openChat(a.page, chat.id, bob.name);
  await openChat(b.page, chat.id, alice.name);

  const words = "Look at this pier";
  await add(a.page, "Photos", [await picture(a.page, "image/jpeg", "a.jpg")]);
  await box(a.page, bob.name).fill(words);
  await sendAttached(a.page);

  await expect(said(b.page, words)).toBeVisible();
  expect(erased, "the page was told the file is gone").toBeGreaterThan(0);
  await expect(
    log(b.page).getByText("This photo is no longer available.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(photo(log(b.page), 1, 1, alice.name)).toHaveCount(0);
  await expect(log(b.page).locator("img")).toHaveCount(0);
  await shot(b.page, testInfo, "messages-photo-gone-in-chat");
  await checkAccessibility(b.page);
});

for (const kind of ["group", "chapter chat"] as const) {
  test(`Confirm a ${kind}'s photo set in Edit group is shown to the others`, async ({
    browser,
  }, testInfo) => {
    const people = [await liveMember(), await liveMember(), await liveMember()];
    const [alice, bob] = people;
    const chat =
      kind === "group"
        ? await liveChat(...people)
        : await chapterChat(people, "everyone");
    const a = await signedIn(browser, testInfo, alice!);
    await openChat(a.page, chat.id, chat.groupName);

    await click(a.page.getByRole("button", { name: /about this chat/ }));
    const about = a.page.getByRole("region", {
      name: "About this chat",
      exact: true,
    });
    await click(about.getByRole("tab", { name: "Settings", exact: true }));
    await click(
      about.getByRole("button", {
        name: "Edit name, photo and description",
        exact: true,
      }),
    );
    const edit = a.page.getByRole("dialog").last();
    const picker = a.page.waitForEvent("filechooser");
    await click(
      edit.getByRole("button", { name: "Choose a photo", exact: true }),
    );
    await (await picker).setFiles(await picture(a.page, "image/jpeg", "g.jpg"));
    await shot(a.page, testInfo, "messages-group-photo");
    await checkAccessibility(a.page);
    await click(edit.getByRole("button", { name: "Save", exact: true }));
    await expect(a.page.getByRole("dialog")).toHaveCount(0);

    const saved = async () =>
      (
        await query<{ photo_file_id: string | null }>(
          sql`select photo_file_id from chats where id = ${chat.id}`,
        )
      )[0]!.photo_file_id;
    await expect.poll(saved).not.toBeNull();
    // Nothing delivers what HQ queues in this run.
    await tellChat(chat.id);

    const b = await signedIn(browser, testInfo, bob!);
    await openChat(b.page, chat.id, chat.groupName);
    const shownPhoto = b.page
      .locator(`img[src*="/v1/files/c/${chat.id}/${await saved()}"]`)
      .filter({ visible: true })
      .first();
    await expect(shownPhoto).toBeVisible();
    await expect
      .poll(() =>
        shownPhoto.evaluate((el) => (el as HTMLImageElement).naturalWidth),
      )
      .toBeGreaterThan(0);
  });
}

test("Confirm a photo opened from the small window covers the page", async ({
  browser,
}, testInfo) => {
  test.skip(testInfo.project.name.startsWith("phone"), "Computers only");
  const [alice, bob] = [await liveMember(), await liveMember()];
  const chat = await liveChat(alice, bob);
  const a = await signedIn(browser, testInfo, alice);
  const b = await signedIn(browser, testInfo, bob);
  await openChat(a.page, chat.id, bob.name);
  await add(a.page, "Photos", [await picture(a.page, "image/jpeg", "a.jpg")]);
  await sendAttached(a.page);

  await b.page.goto("/");
  await click(
    b.page.getByRole("button", { name: /^Messages(, \d+ unread)?$/ }),
  );
  const small = b.page.getByRole("region", { name: "Messages", exact: true });
  await click(
    small
      .getByRole("link", { name: startsWith(alice.name) })
      .or(small.getByRole("button", { name: startsWith(alice.name) }))
      .first(),
  );
  await click(photo(b.page, 1, 1, alice.name));

  const viewer = b.page.getByRole("dialog").filter({
    has: b.page.getByRole("button", {
      name: "Make the photo bigger",
      exact: true,
    }),
  });
  await expect(viewer).toBeVisible();
  const window = b.page.viewportSize()!;
  await expect
    .poll(async () => {
      const at = (await viewer.boundingBox())!;
      return [Math.round(at.width), Math.round(at.height)];
    })
    .toEqual([window.width, window.height]);
  await shot(b.page, testInfo, "messages-photo-from-small-window");
});

test("Confirm a reported photo stays hidden until Show photo", async ({
  browser,
  context,
  page,
}, testInfo) => {
  const [sender, reporter] = [await liveMember(), await liveMember()];
  const chat = await liveChat(sender, reporter);
  const words = `Look at this pier ${chat.id.slice(0, 8)}`;
  try {
    const a = await signedIn(browser, testInfo, sender);
    const b = await signedIn(browser, testInfo, reporter);
    await openChat(a.page, chat.id, reporter.name);
    await openChat(b.page, chat.id, sender.name);

    await add(a.page, "Photos", [
      await picture(a.page, "image/jpeg", "pier.jpg"),
    ]);
    await a.page
      .getByRole("textbox", { name: `Message ${reporter.name}`, exact: true })
      .fill(words);
    await sendAttached(a.page);

    // The message's options: a finger held on it, or a right-click.
    const target = said(b.page, words);
    await expect(target).toBeVisible();
    const item = b.page.getByRole("menuitem", { name: "Report", exact: true });
    if (isPhone(b.page)) {
      const at = (await target.boundingBox())!;
      const touches = await b.context.newCDPSession(b.page);
      await touches.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: at.x + 12, y: at.y + at.height / 2 }],
      });
      await expect(item).toBeVisible();
      await touches.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
    } else {
      await target.click({ button: "right" });
    }
    await click(item);
    await click(
      b.page
        .getByRole("dialog")
        .getByRole("radio", { name: /^Harassment or bullying/ }),
    );
    await click(
      b.page
        .getByRole("dialog")
        .getByRole("button", { name: "Send report", exact: true }),
    );
    await expect(b.page.getByRole("dialog")).toHaveAccessibleName(
      "Report sent",
    );

    const [report] = await query<{ id: string }>(
      sql`select id from message_reports
          where reporter_member_id = ${reporter.id}`,
    );
    const asked: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/v1/files/")) asked.push(request.url());
    });
    await signIn(context, SEEDED.exec);
    await page.goto(`/message-reports/${report!.id}`);
    const main = page.getByRole("main");
    const showPhoto = main.getByRole("button", {
      name: "Show photo",
      exact: true,
    });
    await expect(main).toContainText(
      "1 photo, hidden until you choose to see it.",
    );
    await expect(showPhoto).toBeVisible();
    expect(asked, "nothing of it is loaded before that").toEqual([]);
    await checkAccessibility(page);

    await click(showPhoto);
    const shown = main.locator(`img[src*="/v1/files/r/${report!.id}/"]`);
    await expect
      .poll(() => shown.evaluate((el) => (el as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(0);
    await shot(page, testInfo, "message-report-photo");
  } finally {
    await query(
      sql`delete from message_reports
          where reporter_member_id = ${reporter.id}`,
    );
  }
});
