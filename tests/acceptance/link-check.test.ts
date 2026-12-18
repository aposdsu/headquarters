// Acceptance tests for the one check that says whether a linked file opens for
// anyone: a shared file, an event file or a meeting-minutes Doc. Vitest + PGlite
// (chapter settings only), the example web (link-test-pages.ts) and a small
// fake Google Drive started here. The screens are in shared-files.spec.ts and
// event-files.spec.ts; the add actions are in shared-files.test.ts and
// event-files.test.ts.
//
// The interface these tests build to (written before any code):
//   server/links/check.ts
//     checkLinkedFile(db, url: string, options?: { resourceKey?: string | null; accessToken?: string; preview?: boolean })
//       -> { opens: "yes"; file: LinkedFile; preview: LinkPreview | null }
//        | { opens: "no"; why: "not-a-link" | "sign-in" | "not-found" | "refused"; file: LinkedFile | null }
//        | { opens: "unknown" }
//       LinkedFile = { url (as given, without #fragment), site (host without "www."),
//         title (a Drive file's name; else the page's title; else the file name in the path; else the site),
//         kind: "doc" | "sheet" | "slides" | "pdf" | "image" | "page" | "file",
//         driveFileId, resourceKey, createdAt: Date | null, modifiedAt: Date | null,
//         owner: string | null (a Drive file's owner's address, when Google gives it),
//         inChapterDrive: boolean }
//       inChapterDrive: a Drive file owned by an address on the chapter's Workspace domain
//         (chapter setting workspaceDomain), or one in a shared drive (Google's driveId is set).
//         False for links outside Drive and for a Drive file owned elsewhere.
//     A Drive or Docs link is read twice: as a signed-out visitor through the safe reader (this
//     decides whether it opens) and from the Drive API GET /drive/v3/files/{id} with the API key in
//     GOOGLE_API_KEY (or the picker's accessToken as a Bearer token), sending the resource key (the
//     option, else the link's resourcekey parameter) in X-Goog-Drive-Resource-Keys as "<id>/<key>".
//     Any other link is read only through the safe reader. Google or the site not answering is
//     "unknown", never "no". With an accessToken, the API answering 404 is "no"/"not-found" and the
//     API failing is "unknown".
//   Test seams: APP_TEST_PAGES=1 with LINK_TEST_ADDRESS (hosts ending in .test) and GOOGLE_TEST_URL
//     (drive.google.com, docs.google.com and the Drive API).
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { startLinkPages, type LinkPages } from "./link-test-pages.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

// ---- a fake Google Drive ----------------------------------------------------

type Visitor =
  "open" | "unreadable" | "sign-in" | "missing" | "error" | "silent";
type DriveSetup = {
  /** What a signed-out visitor to the file's page sees. */
  visitor: Visitor;
  /** What the Drive API answers: a status, and the file's fields for 200. */
  api: { status: number; file?: Record<string, unknown> };
};
type ApiCall = {
  id: string;
  query: URLSearchParams;
  headers: IncomingHttpHeaders;
};

const CREATED = "2026-09-01T10:00:00.000Z";
const MODIFIED = "2026-12-10T15:30:00.000Z";
const MIME = {
  doc: "application/vnd.google-apps.document",
  sheet: "application/vnd.google-apps.spreadsheet",
  slides: "application/vnd.google-apps.presentation",
  pdf: "application/pdf",
  image: "image/png",
} as const;

type FakeDrive = {
  server: Server;
  url: string;
  files: Map<string, DriveSetup>;
  apiCalls: ApiCall[];
  close: () => Promise<void>;
};

async function startFakeDrive(): Promise<FakeDrive> {
  const files = new Map<string, DriveSetup>();
  const apiCalls: ApiCall[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://drive.test");
    const api = /^\/drive\/v3\/files\/([\w-]+)$/.exec(url.pathname);
    if (api) {
      const id = api[1]!;
      apiCalls.push({ id, query: url.searchParams, headers: req.headers });
      const setup = files.get(id);
      if (!setup) {
        res.writeHead(404, { "content-type": "application/json" });
        return void res.end('{"error":{"code":404}}');
      }
      res.writeHead(setup.api.status, { "content-type": "application/json" });
      return void res.end(JSON.stringify(setup.api.file ?? { error: {} }));
    }
    const id =
      /^\/(?:file|document|spreadsheets|presentation)\/d\/([\w-]+)/.exec(
        url.pathname,
      )?.[1] ?? url.searchParams.get("id");
    const setup = id ? files.get(id) : undefined;
    if (!setup) {
      res.writeHead(404, { "content-type": "text/html" });
      return void res.end("<html><title>Not found</title></html>");
    }
    switch (setup.visitor) {
      case "open":
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return void res.end(
          "<!doctype html><html><head><title>Drive page</title></head></html>",
        );
      case "unreadable":
        // Opens for anyone, but is not a page a preview can be read from.
        res.writeHead(200, { "content-type": "application/octet-stream" });
        return void res.end("not a web page");
      case "sign-in":
        res.writeHead(302, {
          location:
            "https://accounts.google.com/ServiceLogin?continue=https://drive.google.com/",
        });
        return void res.end();
      case "missing":
        res.writeHead(404, { "content-type": "text/html" });
        return void res.end("<html><title>Not found</title></html>");
      case "error":
        res.writeHead(503, { "content-type": "text/html" });
        return void res.end("<html><title>Unavailable</title></html>");
      case "silent":
        return; // never answers
    }
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return {
    server,
    url: `http://127.0.0.1:${port}`,
    files,
    apiCalls,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

let pages: LinkPages;
let drive: FakeDrive;
const open: { close: () => Promise<void> }[] = [];
const saved: Record<string, string | undefined> = {};
const ENV = [
  "APP_TEST_PAGES",
  "LINK_TEST_ADDRESS",
  "GOOGLE_TEST_URL",
  "GOOGLE_API_KEY",
  "APP_SWITCHES",
];

beforeAll(async () => {
  pages = await startLinkPages();
  drive = await startFakeDrive();
});
afterAll(async () => {
  await pages.close();
  await drive.close();
});
beforeEach(() => {
  for (const name of ENV) saved[name] = process.env[name];
  delete process.env.APP_SWITCHES;
  process.env.APP_TEST_PAGES = "1";
  process.env.LINK_TEST_ADDRESS = pages.address;
  process.env.GOOGLE_TEST_URL = drive.url;
  process.env.GOOGLE_API_KEY = "test-api-key";
  drive.files.clear();
  drive.apiCalls.length = 0;
});
afterEach(async () => {
  for (const name of ENV) {
    if (saved[name] === undefined) delete process.env[name];
    else process.env[name] = saved[name];
  }
  while (open.length) await open.pop()!.close();
});

let counter = 0;
/** A Drive file id the fake knows, with what a visitor and the API see. */
function addFile(
  setup: Partial<DriveSetup> & { file?: Record<string, unknown> } = {},
): string {
  const id = `1chk${String(++counter).padStart(4, "0")}abcdefghijklmnop`;
  drive.files.set(id, {
    visitor: setup.visitor ?? "open",
    api: setup.api ?? {
      status: 200,
      file: {
        name: "Chapter minutes",
        mimeType: MIME.doc,
        createdTime: CREATED,
        modifiedTime: MODIFIED,
        owners: [{ emailAddress: "secretary@chapter.test" }],
        ...setup.file,
      },
    },
  });
  return id;
}
const docUrl = (id: string, extra = "") =>
  `https://docs.google.com/document/d/${id}/edit${extra}`;
const fileUrl = (id: string, extra = "") =>
  `https://drive.google.com/file/d/${id}/view${extra}`;

async function world(workspaceDomain: string | null = "chapter.org") {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  if (workspaceDomain) {
    await t.db
      .insert(s.chapterSettings)
      .values({ name: "workspaceDomain", value: workspaceDomain });
  }
  const { checkLinkedFile } = await load("@root/server/links/check.ts");
  return {
    ...t,
    check: (url: string, options?: Record<string, unknown>) =>
      checkLinkedFile(t.db, url, options),
  };
}

// ---- a Drive file: does it open, and what is it ---------------------------------

describe("Checking a link to a Drive file", () => {
  it("Confirm a Drive file anyone with the link can open comes back as opening, with its name, kind and dates", async () => {
    const w = await world();
    const id = addFile();
    const r = await w.check(docUrl(id, "#heading=h.1"));
    expect(r.opens, JSON.stringify(r)).toBe("yes");
    expect(r.file.title).toBe("Chapter minutes");
    expect(r.file.kind).toBe("doc");
    expect(r.file.driveFileId).toBe(id);
    expect(r.file.site).toBe("docs.google.com");
    expect(r.file.url).toBe(docUrl(id));
    expect(r.file.createdAt.toISOString()).toBe(CREATED);
    expect(r.file.modifiedAt.toISOString()).toBe(MODIFIED);
    expect(r.file.owner).toBe("secretary@chapter.test");
  });

  it("Confirm the kind of a Drive file follows what Google says it is", async () => {
    const w = await world();
    for (const kind of ["doc", "sheet", "slides", "pdf", "image"] as const) {
      const id = addFile({
        file: { name: `A ${kind}`, mimeType: MIME[kind] },
      });
      const r = await w.check(fileUrl(id));
      expect(r.opens, kind).toBe("yes");
      expect(r.file.kind, kind).toBe(kind);
      expect(r.file.title, kind).toBe(`A ${kind}`);
    }
  });

  it("Confirm the Drive API is asked with the API key, and with the resource key from the link", async () => {
    const w = await world();
    const id = addFile();
    const r = await w.check(fileUrl(id, "?resourcekey=0-abcDEF"));
    expect(r.opens).toBe("yes");
    expect(r.file.resourceKey).toBe("0-abcDEF");
    expect(drive.apiCalls.length).toBeGreaterThan(0);
    const call = drive.apiCalls[0]!;
    expect(call.id).toBe(id);
    expect(call.query.get("key")).toBe("test-api-key");
    expect(call.headers["x-goog-drive-resource-keys"]).toBe(`${id}/0-abcDEF`);
    expect(call.headers.authorization).toBeUndefined();
  });

  it("Confirm a resource key given with the check is used over the one in the link", async () => {
    const w = await world();
    const id = addFile();
    await w.check(fileUrl(id, "?resourcekey=0-fromlink"), {
      resourceKey: "0-given",
    });
    expect(drive.apiCalls[0]!.headers["x-goog-drive-resource-keys"]).toBe(
      `${id}/0-given`,
    );
  });

  it("Confirm a Drive file only its owner can open does not open", async () => {
    const w = await world();
    // Google's API key sees only files anyone with the link can open: a private one is a 404.
    const id = addFile({
      visitor: "sign-in",
      api: { status: 404 },
    });
    const r = await w.check(docUrl(id));
    expect(r.opens, JSON.stringify(r)).toBe("no");
    expect(r.why).toBe("sign-in");
  });

  it("Confirm a Drive file that is gone is reported as not found", async () => {
    const w = await world();
    const id = addFile({ visitor: "missing", api: { status: 404 } });
    const r = await w.check(fileUrl(id));
    expect(r.opens, JSON.stringify(r)).toBe("no");
    expect(r.why).toBe("not-found");
  });

  it("Confirm a file the picker's account chose is read with that account's token, not the API key", async () => {
    const w = await world();
    const id = addFile();
    const r = await w.check(fileUrl(id), { accessToken: "picker-token" });
    expect(r.opens, JSON.stringify(r)).toBe("yes");
    const call = drive.apiCalls[0]!;
    expect(call.headers.authorization).toBe("Bearer picker-token");
    expect(call.query.get("key")).toBeNull();
  });

  it("Confirm the share preview is read for a Drive-less page only when asked or needed", async () => {
    const w = await world();
    const asked = await w.check("http://news.test/article?c=preview", {
      preview: true,
    });
    expect(asked.opens, JSON.stringify(asked)).toBe("yes");
    expect(asked.preview.title).toBe("Spring Food Drive Wrap-up");
    expect(asked.preview.imageUrl).toContain("/img/card.png");
  });
});

// ---- a link outside Drive ------------------------------------------------------

describe("Checking a link outside Drive", () => {
  it("Confirm a page that opens comes back with its title and site, and a fragment dropped", async () => {
    const w = await world();
    const r = await w.check("http://www.shop.test/item?c=1#reviews");
    expect(r.opens, JSON.stringify(r)).toBe("yes");
    expect(r.file.site).toBe("shop.test");
    expect(r.file.title).toBe("Blue mug");
    expect(r.file.kind).toBe("page");
    expect(r.file.url).toBe("http://www.shop.test/item?c=1");
    expect(r.file.driveFileId).toBeNull();
    expect(r.file.inChapterDrive).toBe(false);
    expect(drive.apiCalls).toEqual([]);
  });

  it("Confirm a PDF is a pdf, named by its file name", async () => {
    const w = await world();
    const r = await w.check("http://files.test/Minutes-March.pdf");
    expect(r.opens, JSON.stringify(r)).toBe("yes");
    expect(r.file.kind).toBe("pdf");
    expect(r.file.title).toContain("Minutes-March");
  });

  it("Confirm a link that isn't a web address is not a link", async () => {
    const w = await world();
    for (const bad of [
      "not a link",
      "ftp://files.test/a.pdf",
      "javascript:1",
    ]) {
      const r = await w.check(bad);
      expect(r, bad).toMatchObject({ opens: "no", why: "not-a-link" });
    }
  });

  it("Confirm a page that needs signing in, or answers 401 or 403, is reported as needing sign-in", async () => {
    const w = await world();
    for (const path of [
      "/to-login",
      "/to-signin",
      "/to-servicelogin",
      "/to-google",
      "/to-microsoft",
      "/status/401",
      "/status/403",
    ]) {
      const r = await w.check(`http://news.test${path}`);
      expect(r, path).toMatchObject({ opens: "no", why: "sign-in" });
    }
  });

  it("Confirm a page that answers 404 or 410 is reported as not found", async () => {
    const w = await world();
    for (const code of [404, 410]) {
      const r = await w.check(`http://news.test/status/${code}`);
      expect(r, String(code)).toMatchObject({ opens: "no", why: "not-found" });
    }
  });

  it("Confirm a redirect to a private address is refused and never followed", async () => {
    const w = await world();
    for (const path of [
      "/to-metadata",
      "/to-loopback",
      "/to-port",
      "/to-ftp",
    ]) {
      const r = await w.check(`http://news.test${path}`);
      expect(r, path).toMatchObject({ opens: "no", why: "refused" });
    }
  });

  it("Confirm a link straight to a private address is refused", async () => {
    const w = await world();
    delete process.env.APP_TEST_PAGES;
    for (const address of [
      "http://127.0.0.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.5/files/a.pdf",
    ]) {
      const r = await w.check(address);
      expect(r, address).toMatchObject({ opens: "no", why: "refused" });
    }
  });
});

// ---- is it in the chapter's Drive ------------------------------------------------

describe("Whether a Google Doc is in the chapter's Drive", () => {
  it("Confirm a Doc owned by an address on the chapter's Workspace domain is in the chapter's Drive", async () => {
    const w = await world("chapter.org");
    const id = addFile({
      file: { owners: [{ emailAddress: "Secretary@Chapter.org" }] },
    });
    const r = await w.check(docUrl(id));
    expect(r.opens, JSON.stringify(r)).toBe("yes");
    expect(r.file.inChapterDrive).toBe(true);
  });

  it("Confirm a Doc in a shared drive, which has no owners, is in the chapter's Drive", async () => {
    const w = await world("chapter.org");
    const id = addFile({
      file: { owners: undefined, driveId: "0Ashared-drive-id" },
    });
    const r = await w.check(docUrl(id));
    expect(r.opens, JSON.stringify(r)).toBe("yes");
    expect(r.file.owner).toBeNull();
    expect(r.file.inChapterDrive).toBe(true);
  });

  it("Confirm a personal Doc is not in the chapter's Drive, nor one owned by a lookalike domain", async () => {
    const w = await world("chapter.org");
    for (const owner of [
      "someone@gmail.com",
      "someone@evilchapter.org",
      "someone@chapter.org.example.com",
    ]) {
      const id = addFile({ file: { owners: [{ emailAddress: owner }] } });
      const r = await w.check(docUrl(id));
      expect(r.opens, owner).toBe("yes");
      expect(r.file.inChapterDrive, owner).toBe(false);
    }
  });

  it("Confirm no Doc is in the chapter's Drive while no Workspace domain is set", async () => {
    const w = await world(null);
    const id = addFile({
      file: { owners: [{ emailAddress: "secretary@chapter.org" }] },
    });
    const r = await w.check(docUrl(id));
    expect(r.opens).toBe("yes");
    expect(r.file.inChapterDrive).toBe(false);
  });
});

// ---- Google or the site not answering ----------------------------------------------

describe("When Google or the site doesn't answer", () => {
  it("Confirm a page that never answers is unknown after the reader's 5 seconds, not 'no'", async () => {
    const w = await world();
    const started = Date.now();
    const r = await w.check("http://news.test/slow");
    expect(r).toEqual({ opens: "unknown" });
    expect(Date.now() - started).toBeLessThan(9_000);
  }, 20_000);

  it("Confirm a site answering with a server error is unknown, not 'no'", async () => {
    const w = await world();
    for (const code of [500, 502, 503]) {
      const r = await w.check(`http://news.test/status/${code}`);
      expect(r, String(code)).toEqual({ opens: "unknown" });
    }
  });

  it("Confirm a name that doesn't resolve is unknown, not 'no'", async () => {
    const w = await world();
    delete process.env.APP_TEST_PAGES;
    const r = await w.check("https://no-such-host.invalid/minutes.pdf");
    expect(r).toEqual({ opens: "unknown" });
  }, 20_000);

  it("Confirm Google's page and the Drive API both failing is unknown, not 'no'", async () => {
    const w = await world();
    const id = addFile({ visitor: "error", api: { status: 500 } });
    expect(await w.check(docUrl(id))).toEqual({ opens: "unknown" });
  });

  it("Confirm a Drive page that never answers while the API fails is unknown", async () => {
    const w = await world();
    const id = addFile({ visitor: "silent", api: { status: 500 } });
    const started = Date.now();
    expect(await w.check(docUrl(id))).toEqual({ opens: "unknown" });
    expect(Date.now() - started).toBeLessThan(9_000);
  }, 20_000);

  it("Confirm a Drive file that opens still opens when the Drive API fails", async () => {
    const w = await world();
    const id = addFile({ visitor: "open", api: { status: 500 } });
    const r = await w.check(docUrl(id));
    expect(r.opens, JSON.stringify(r)).toBe("yes");
    expect(r.file.driveFileId).toBe(id);
  });

  it("Confirm with the picker's token, the API answering 404 is not found and the API failing is unknown", async () => {
    const w = await world();
    const gone = addFile({ visitor: "sign-in", api: { status: 404 } });
    expect(
      await w.check(fileUrl(gone), { accessToken: "picker-token" }),
    ).toMatchObject({ opens: "no", why: "not-found" });
    const failing = addFile({ visitor: "sign-in", api: { status: 500 } });
    expect(
      await w.check(fileUrl(failing), { accessToken: "picker-token" }),
    ).toEqual({ opens: "unknown" });
  });
});

// ---- the shared-file and event-file checks go through it ---------------------------

/** An organiser who can add event files, in a fresh database. */
async function organiser() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t = await createTestDb();
  open.push(t);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await t.db.insert(table).values(values).returning())[0] as {
      id: string;
    };
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  const member = await insert(s.members, {
    firstName: "Test",
    lastName: "Organiser",
    email: "organiser@example.test",
  });
  const role = await insert(s.roles, { name: `Role ${member.id}` });
  await insert(s.rolePermissions, {
    roleId: role.id,
    permission: "edit-all-calendars",
  });
  await insert(s.grants, {
    roleId: role.id,
    termId: term.id,
    memberId: member.id,
  });
  await insert(s.featureSwitches, { name: "events", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  return { t, s, actor: { memberId: member.id } };
}

describe("Event files use the same check", () => {
  it("Confirm an event file's Drive link is named by the Drive file and one only its owner can open needs signing in", async () => {
    const { t, actor } = await organiser();
    const { checkEventFileLink } = await load(
      "@root/server/actions/event-files.ts",
    );

    const shared = addFile({ file: { name: "Beach cleanup sign-up sheet" } });
    const r = await checkEventFileLink(t.db, actor, { url: fileUrl(shared) });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data.opens).toBe("public");
    expect(r.data.name).toBe("Beach cleanup sign-up sheet");
    expect(drive.apiCalls.map((c) => c.id)).toContain(shared);

    const priv = addFile({ visitor: "sign-in", api: { status: 404 } });
    const p = await checkEventFileLink(t.db, actor, { url: fileUrl(priv) });
    expect(p.ok, JSON.stringify(p)).toBe(true);
    expect(p.data.opens).toBe("sign-in");
  });

  it("Confirm an event file's Drive link keeps the Drive file's name and drive.google.com as its site when the page can't be read", async () => {
    const { t, s, actor } = await organiser();
    const { checkEventFileLink } = await load(
      "@root/server/actions/event-files.ts",
    );
    const id = addFile({
      visitor: "unreadable",
      file: { name: "Beach cleanup sign-up sheet" },
    });
    const url = fileUrl(id);
    const r = await checkEventFileLink(t.db, actor, { url });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.data.opens).toBe("public");
    expect(r.data.name).toBe("Beach cleanup sign-up sheet");

    const kept = await t.db.select().from(s.linkPreviews);
    const row = kept.find((k: { url: string }) => k.url === url);
    expect(row?.preview?.title).toBe("Beach cleanup sign-up sheet");
    expect(row?.preview?.title).not.toBe("drive.google.com");
    expect(row?.preview?.site).toBe("drive.google.com");
  });
});
