import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { GET as announcementImage } from "@/app/announcements/image/[id]/route.ts";
import { update } from "@/app/(app)/(shell)/events/actions.ts";
import { GET as calendarFile } from "@/app/(app)/(shell)/events/[id]/calendar.ics/route.ts";
import { GET as eventFile } from "@/app/(app)/(shell)/events/[id]/files/[fileId]/route.ts";
import { proxy } from "@/proxy.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import {
  admins,
  announcements,
  eventFiles,
  events,
  featureSwitches,
  groups,
  members,
  positionHolders,
  positions,
  storedFiles,
  terms,
} from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { loadAccess } from "@/server/permissions/check.ts";
import { resetStorage, setStorage } from "@/server/storage/client.ts";
import { createFakeR2 } from "../acceptance/support/fake-r2.ts";
import { createTestDb } from "../support/db.ts";

// What a page's own requests (its server actions and the files it links to)
// answer each member, with who's signed in stood in for. Each decides for
// itself: none counts on the proxy having looked at the address first.

type Db = Awaited<ReturnType<typeof createTestDb>>;
const asking = vi.hoisted(() => ({
  db: null as unknown,
  memberId: null as string | null,
}));
const actor = () => asking.memberId && { memberId: asking.memberId };
vi.mock("next/cache", () => ({ refresh: () => {} }));
vi.mock("@/server/db/index.ts", async (original) => ({
  ...(await original<typeof import("@/server/db/index.ts")>()),
  getDb: () => asking.db,
}));
vi.mock("@/server/actions/actor.ts", () => ({ getActor: async () => actor() }));
vi.mock("@/server/request.ts", () => ({
  getRequestActor: async () => actor(),
  getRequestAccess: async () =>
    asking.memberId ? loadAccess(asking.db as Db["db"], asking.memberId) : null,
}));

let t: Db;
let saved: string | undefined;
let termId: string;
let groupId: string;
/** An admin, someone in the group, and someone who isn't. */
let admin: string;
let inGroup: string;
let plain: string;

const signedInAs = (memberId: string | null) => {
  asking.memberId = memberId;
};

async function member() {
  const [m] = await t.db
    .insert(members)
    .values({ firstName: "Pat", lastName: "Test" })
    .returning();
  return m!.id;
}

/** An event for everyone, or for the group only. */
async function event(only = false) {
  const [e] = await t.db
    .insert(events)
    .values({
      title: "Beach cleanup",
      startsAt: new Date("2027-03-02T22:00:00Z"),
      endsAt: new Date("2027-03-03T00:00:00Z"),
      whoCanSee: only
        ? { accountTypeIds: [], groupIds: [groupId], positionIds: [] }
        : null,
    })
    .returning();
  return e!.id;
}

async function storedFile(
  kind: string,
  uploadedBy: string,
  belongsTo: { type: string; id: string },
) {
  const [file] = await t.db
    .insert(storedFiles)
    .values({
      key: `${kind}/${crypto.randomUUID()}`,
      bucket: "hq-test-private",
      kind,
      size: 1,
      contentType: "image/webp",
      uploadedBy,
      confirmedAt: new Date("2027-02-10T20:00:00Z"),
      belongsToType: belongsTo.type,
      belongsToId: belongsTo.id,
    })
    .returning();
  return file!;
}

beforeAll(async () => {
  saved = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
  t = await createTestDb();
  asking.db = t.db;
  setStorage(createFakeR2().storage);
  await t.db
    .insert(featureSwitches)
    .values(
      ["events", "announcements"].map((name) => ({ name, state: "everyone" })),
    );
  const [term] = await t.db
    .insert(terms)
    .values({
      name: "Spring 2027",
      startsOn: "2027-01-19",
      endsOn: "2027-05-14",
      isCurrent: true,
    })
    .returning();
  termId = term!.id;
  const [group] = await t.db
    .insert(groups)
    .values({ name: "Social committee" })
    .returning();
  groupId = group!.id;
  const [position] = await t.db
    .insert(positions)
    .values({ groupId, name: "Social member" })
    .returning();
  [admin, inGroup, plain] = [await member(), await member(), await member()];
  await t.db.insert(admins).values({ memberId: admin });
  await t.db
    .insert(positionHolders)
    .values({ positionId: position!.id, termId, memberId: inGroup });
});
afterAll(async () => {
  resetStorage();
  if (saved !== undefined) process.env.APP_SWITCHES = saved;
  await t.close();
});
beforeEach(() => {
  pinClock(new Date("2027-02-10T20:00:00Z"));
  clearSwitchCache();
});
afterEach(() => {
  signedInAs(null);
  unpinClock();
});

describe("saving an event's changes", () => {
  /** What the form sends with a field left empty. */
  const incomplete = (id: string) => ({ id, title: "", loaded: { at: 0 } });

  it("answers who may not edit it before anything else that's wrong", async () => {
    signedInAs(plain);
    expect(await update(incomplete(await event()))).toEqual({
      ok: false,
      error: "forbidden",
      now: null,
    });
    // An event they can't see is as one that isn't there.
    const gone = { ok: false, error: "not-found", now: null };
    expect(await update(incomplete(await event(true)))).toEqual(gone);
    expect(await update(incomplete(crypto.randomUUID()))).toEqual(gone);
    signedInAs(null);
    expect(await update(incomplete(await event(true)))).toEqual({
      ok: false,
      error: "not-signed-in",
      now: null,
    });
  });

  it("answers whoever may edit it with what's wrong and the event as it is now", async () => {
    signedInAs(admin);
    expect(await update(incomplete(await event(true)))).toMatchObject({
      ok: false,
      error: "invalid-input",
      now: { values: { title: "Beach cleanup" } },
    });
  });
});

describe("an event's files", () => {
  it("are for whoever can see the event", async () => {
    const id = await event(true);
    const upload = await storedFile("event-file", admin, { type: "event", id });
    const [file] = await t.db
      .insert(eventFiles)
      .values({ eventId: id, storedFileId: upload.id, name: "Flyer.pdf" })
      .returning();
    const calendar = () =>
      calendarFile(new Request(`http://localhost/events/${id}/calendar.ics`), {
        params: Promise.resolve({ id }),
      });
    const download = () =>
      eventFile(new Request(`http://localhost/events/${id}/files/x`), {
        params: Promise.resolve({ id, fileId: file!.id }),
      });

    signedInAs(inGroup);
    expect((await calendar()).status).toBe(200);
    expect((await download()).headers.get("location")).toContain(upload.key);

    signedInAs(plain);
    // The event's page, which says it's no longer available.
    const sent = await calendar();
    expect(sent.status).toBe(307);
    expect(sent.headers.get("location")).toBe(`/events/${id}`);
    expect((await download()).status).toBe(404);
  });
});

it("opens an announcement's image only while announcements are on", async () => {
  const image = await storedFile("announcement-image", admin, {
    type: "announcement",
    id: "pending",
  });
  const [row] = await t.db
    .insert(announcements)
    .values({
      text: "Hello",
      postedBy: admin,
      imageFileId: image.id,
      audience: { kind: "everyone" },
    })
    .returning();
  const open = () =>
    announcementImage(new Request("http://localhost/"), {
      params: Promise.resolve({ id: row!.id }),
    });
  signedInAs(admin);
  expect((await open()).status).toBe(302);
  await t.db
    .update(featureSwitches)
    .set({ state: "off" })
    .where(eq(featureSwitches.name, "announcements"));
  clearSwitchCache();
  expect((await open()).status).toBe(404);
});

describe("an address with plain characters written as codes", () => {
  const ask = async (path: string) =>
    (await proxy(new NextRequest(`http://localhost${path}`))).headers.get(
      "location",
    );

  it("goes to the plain one before anything is decided about it", async () => {
    const id = crypto.randomUUID();
    const coded = `%${id.charCodeAt(0).toString(16)}${id.slice(1)}`;
    expect(await ask(`/events/${coded}/calendar.ics?a=%61`)).toBe(
      `http://localhost/events/${id}/calendar.ics?a=%61`,
    );
    expect(await ask("/%64esign/live")).toBe("http://localhost/design/live");
    expect(await ask("/%73ystem%2Fadmins")).toBe(
      "http://localhost/system%2Fadmins",
    );
  });

  it("stays as it is when the codes stand for something else", async () => {
    expect(await ask("/about/caf%C3%A9%20%2F%25")).toBeNull();
  });
});
