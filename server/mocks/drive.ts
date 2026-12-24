import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import badRequest from "./answers/drive/error-400-bad-request.json";
import signInRefused from "./answers/drive/error-401-invalid-token.json";
import driveOff from "./answers/drive/error-403-drive-api-off.json";
import appsOff from "./answers/drive/error-403-drive-apps-turned-off.json";
import driveFull from "./answers/drive/error-403-drive-full.json";
import notGiven from "./answers/drive/error-403-file-not-given-to-app.json";
import mayNotChange from "./answers/drive/error-403-may-not-change-file.json";
import sharedDriveFull from "./answers/drive/error-403-shared-drive-full.json";
import sharingTooFast from "./answers/drive/error-403-sharing-too-fast.json";
import tooFast from "./answers/drive/error-403-too-fast-for-user.json";
import notFound from "./answers/drive/error-404-not-found.json";
import down from "./answers/gmail/error-500.json";
import permissionMissing from "./answers/gmail/error-403-permission-missing.json";
import { type FailureOf, json, loseAnswer, neverAnswer } from "./failures.ts";
import { allows, type GoogleSignIn, nameOf } from "./google-sign-in.ts";
import { PICKER_SCRIPT } from "./picker-script.ts";
import { keepIn, kept, type Store } from "./store.ts";

// The mock Google Drive: files made up for whoever signs in, and the ones HQ
// uploads, of which it keeps the details and never the bytes. HQ sees a file
// only once it made it or someone picked it for HQ, as with Google. It also
// plays the pages a stranger's browser gets for a file, and what the file
// picker's window does. Google doesn't say everything, so these are guesses:
// that a picked folder takes new files, that one in the trash doesn't, what a
// cancelled upload answers, that a piece from the wrong place is refused, and
// how the picker divides files between its lists.

type Env = Record<string, string | undefined>;

const SERVICE = "drive";
const FILE = "drive-file";
const UPLOAD = "drive-upload";

const API = "https://www.googleapis.com/drive/v3/files";
const UPLOADS = "https://www.googleapis.com/upload/drive/v3/files";
/** Where a stranger's browser opens a file, and is sent to sign in. */
const PAGES = ["https://drive.google.com", "https://docs.google.com"];
const SIGN_IN = "https://accounts.google.com/v3/signin/";

const FOLDER = "application/vnd.google-apps.folder";
const DOC = "application/vnd.google-apps.document";
const SHEET = "application/vnd.google-apps.spreadsheet";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** Nothing lets go of a file but the person who deletes it. */
const KEPT_DAYS = 100 * 365;
/** Every piece of an upload but the last is a multiple of this. */
const PIECE = 256 * 1024;
const SHARED_DRIVE = "made-up-shared-drive";
/** Whose files the mocks' page gives links to. */
const LINKS_OF = "riley.nguyen@example.test";

/** A small grey picture. */
const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAACgAAAAeCAIAAADRv8uKAAAAKElEQVR4nO3NMQEAAAwCIPs3sK0xtgMKkB6JWCwWi8VisVgsFov/xgPKFWgJviKB7gAAAABJRU5ErkJggg==",
  "base64",
);

type KeptFile = {
  name: string;
  mimeType: string;
  /** Null for one in a shared drive, which has no owner. */
  owner: string | null;
  driveId: string | null;
  /** Who can see it but not change it, besides anyone with the link. */
  readers: string[];
  parents: string[];
  trashed: boolean;
  /** Anyone with the link can view it. */
  anyone: boolean;
  /** Google gives none for a folder or a file of its own kinds. */
  size: number | null;
  appProperties: Record<string, string>;
  createdTime: string;
  modifiedTime: string;
  /** The accounts HQ may use it as: the one that made it, and who picked it. */
  given: string[];
};
export type MadeUpDriveFile = KeptFile & { id: string };

type Session = {
  email: string;
  /** Only pages at this address may send to it. */
  origin: string | null;
  /** The file it's a new version of, or once it's done, the one it made. */
  fileId: string | null;
  file: Pick<KeptFile, "name" | "mimeType" | "parents" | "appProperties">;
  /** The size HQ said it would be. */
  size: number | null;
  got: number;
  state: "open" | "done" | "cancelled";
};

/** The picker's lists, by the names its script gives them. */
const LISTS = {
  DOCS: ({ mimeType }: KeptFile) => mimeType !== FOLDER,
  DOCUMENTS: ({ mimeType }: KeptFile) => mimeType === DOC,
  FOLDERS: ({ mimeType }: KeptFile) => mimeType === FOLDER,
};
export type PickerList = keyof typeof LISTS;
export const isPickerList = (name: string): name is PickerList =>
  Object.hasOwn(LISTS, name);

type Kind = "read" | "change" | "share" | "upload" | "version";
/** The calls it knows: the ones HQ makes. */
const CALLS: Record<string, Kind> = {
  "GET /drive/v3/files/id": "read",
  "PATCH /drive/v3/files/id": "change",
  "POST /drive/v3/files/id/permissions": "share",
  "POST /upload/drive/v3/files": "upload",
  "PATCH /upload/drive/v3/files/id": "version",
};

type Call = {
  kind: Kind;
  request: Request;
  query: URLSearchParams;
  /** Empty for a new file. */
  id: string;
  /** Whose account it's made as, or null with the API key. */
  email: string | null;
  body: Record<string, unknown>;
};

const unknown = (what: string) =>
  new Error(
    `The mock Drive doesn't know ${what}. Teach it what Google's documentation says.`,
  );

/** Google's answer, which names the file. */
const about = (id: string, status: number, body: object) =>
  json(status, JSON.parse(JSON.stringify(body).replaceAll("{fileId}", id)));

const isUploadAddress = (url: string) => {
  const { origin, pathname, searchParams } = new URL(url);
  return (
    `${origin}${pathname}`.startsWith(UPLOADS) && searchParams.has("upload_id")
  );
};

export function createDrive(
  store: Store,
  env: Env,
  signIn: Pick<GoogleSignIn, "accessOf" | "accessWith" | "giveToPage">,
) {
  async function answer(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (!request.url.startsWith("https://www.googleapis.com/"))
      return page(request, url);
    if (isUploadAddress(request.url)) return session(request, url);
    const { method } = request;
    const [, start = "", id = "", rest = ""] =
      /^((?:\/upload)?\/drive\/v3\/files)(?:\/([^/]+)(.*))?$/.exec(
        url.pathname,
      ) ?? [];
    const kind = CALLS[`${method} ${start}${id && "/id"}${rest}`];
    if (!kind) throw unknown(`${method} ${url.pathname}`);
    const isUpload = kind === "upload" || kind === "version";
    if (isUpload && url.searchParams.get("uploadType") !== "resumable")
      throw unknown("an upload that isn't resumable");
    const text = await request.text();
    return api({
      kind,
      request,
      query: url.searchParams,
      id: decodeURIComponent(id),
      email: null,
      body: text ? JSON.parse(text) : {},
    });
  }

  async function api(call: Call): Promise<Response> {
    const { kind, id, request, query } = call;
    const key = query.get("key");
    const failure = await store.takeFailure(
      SERVICE,
      whatCanFail(kind, key !== null),
    );
    if (failure === "sign-in-refused") return json(401, signInRefused);
    const who = key === null ? await signIn.accessOf(request) : null;
    if (key === null ? !who : kind !== "read") return json(401, signInRefused);
    if (key !== null && key !== env.GOOGLE_API_KEY)
      return json(400, badRequest);
    switch (failure) {
      case "refused":
        return json(400, badRequest);
      case "permission-missing":
        return json(403, permissionMissing);
      case "not-given":
        return about(id, 403, notGiven);
      case "may-not-change":
        return about(id, 403, mayNotChange);
      case "drive-full":
        return json(403, driveFull);
      case "shared-drive-full":
        return json(403, sharedDriveFull);
      case "sharing-too-fast":
        return json(403, sharingTooFast);
      case "apps-off":
        return json(403, appsOff);
      case "drive-off":
        return json(403, driveOff);
      case "too-many":
        return json(403, tooFast);
      case "not-found":
        return about(id, 404, notFound);
      case "down":
        return json(500, down);
      case "slow":
        return neverAnswer(request);
    }
    if (who && !allows(who, "drive.file")) return json(403, permissionMissing);
    const answered = await store.alone((tx) =>
      carryOut(tx, { ...call, email: who?.email ?? null }),
    );
    // Only a change that was made can be made without HQ hearing of it.
    return kind !== "read" &&
      answered.ok &&
      (await store.takeFailure(SERVICE, ["answer-lost"]))
      ? loseAnswer()
      : answered;
  }

  async function carryOut(tx: Database, call: Call): Promise<Response> {
    const { kind, id, email, query, body } = call;
    if (kind === "upload") return startNew(tx, call);
    const file = await visible(tx, id, email, query);
    if (!file) return about(id, 404, notFound);
    if (kind === "read")
      return json(200, chosen(file, email, query.get("fields")));
    if (!mayChange(file, email)) return about(id, 403, mayNotChange);
    if (kind === "version") {
      const { name, mimeType, parents, appProperties } = file;
      return start(tx, call, id, {
        name,
        mimeType: typeOf(call) ?? mimeType,
        parents,
        appProperties,
      });
    }
    if (kind === "share") {
      const { type, role, ...others } = body;
      if (type !== "anyone" || role !== "reader" || Object.keys(others).length)
        throw unknown("that way of sharing");
      await keepFile(tx, { ...file, anyone: true });
      return json(200, {
        kind: "drive#permission",
        id: "anyoneWithLink",
        type,
        role,
      });
    }
    const { trashed = file.trashed, appProperties, ...others } = body;
    const [unknownPart] = Object.keys(others);
    if (unknownPart) throw unknown(`how to change a file's ${unknownPart}`);
    const changed = {
      ...file,
      trashed: trashed === true,
      appProperties: marked(file.appProperties, appProperties),
    };
    await keepFile(tx, changed);
    return json(200, chosen(changed, email, query.get("fields")));
  }

  async function startNew(tx: Database, call: Call): Promise<Response> {
    const { email, query, body } = call;
    const { name, mimeType, parents, appProperties, ...others } = body;
    const [unknownPart] = Object.keys(others);
    if (unknownPart) throw unknown(`a new file's ${unknownPart}`);
    const [folderId, second] = Array.isArray(parents)
      ? parents.map(String)
      : [];
    if (!folderId || second !== undefined)
      throw unknown("a new file that isn't in one folder");
    const folder = await visible(tx, folderId, email, query);
    if (!folder || folder.trashed || folder.mimeType !== FOLDER)
      return about(folderId, 404, notFound);
    if (!mayChange(folder, email)) return about(folderId, 403, mayNotChange);
    return start(tx, call, null, {
      name: typeof name === "string" ? name : "Untitled",
      mimeType:
        typeof mimeType === "string"
          ? mimeType
          : (typeOf(call) ?? "application/octet-stream"),
      parents: [folderId],
      appProperties: marked({}, appProperties),
    });
  }

  /** Gives the address the file's bytes go to. */
  async function start(
    tx: Database,
    { email, request }: Call,
    fileId: string | null,
    file: Session["file"],
  ): Promise<Response> {
    const id = `made-up-${randomBytes(24).toString("base64url")}`;
    const size = request.headers.get("x-upload-content-length");
    const data: Session = {
      email: email!,
      origin: request.headers.get("origin"),
      fileId,
      file,
      size: size === null ? null : Number(size),
      got: 0,
      state: "open",
    };
    await keepIn(tx, UPLOAD, id, now(), data);
    const location = new URL(fileId ? `${UPLOADS}/${fileId}` : UPLOADS);
    location.searchParams.set("uploadType", "resumable");
    location.searchParams.set("upload_id", id);
    return new Response(null, { headers: { location: location.href } });
  }

  /** What's sent to an upload's own address, by a page or by HQ. */
  async function session(request: Request, url: URL): Promise<Response> {
    const { method } = request;
    if (method !== "PUT" && method !== "DELETE")
      throw unknown(`${method} for an upload`);
    const id = url.searchParams.get("upload_id")!;
    const body = await request.arrayBuffer();
    const range = request.headers.get("content-range");
    const isQuestion = range !== null && /^bytes \*\/(\d+|\*)$/.test(range);
    const isPiece = method === "PUT" && !isQuestion;
    const failure = await store.takeFailure(SERVICE, [
      "down",
      "slow",
      ...(isPiece
        ? (["upload-stops", "upload-answer-lost", "upload-ended"] as const)
        : []),
    ]);
    if (failure === "slow") return neverAnswer(request);
    const { response, origin } = await store.alone(async (tx) => {
      const [row] = await tx
        .select({ at: kept.at, data: kept.data })
        .from(kept)
        .where(and(eq(kept.kind, UPLOAD), eq(kept.id, id)));
      const upload = row?.data as Session | undefined;
      const save = (data: Session) => keepIn(tx, UPLOAD, id, row!.at, data);
      const response = await (async () => {
        if (failure === "down") return json(500, down);
        if (
          !upload ||
          upload.state === "cancelled" ||
          row!.at.getTime() + WEEK_MS <= now().getTime()
        )
          return about(id, 404, notFound);
        if (failure === "upload-ended") {
          await save({ ...upload, state: "cancelled" });
          return about(id, 404, notFound);
        }
        if (upload.state === "done")
          return method === "DELETE"
            ? json(400, badRequest)
            : finished(tx, upload);
        if (method === "DELETE") {
          await save({ ...upload, state: "cancelled" });
          return new Response(null, { status: 499 });
        }
        if (isQuestion) return soFar(upload.got);
        const piece = pieceOf(request, body.byteLength, upload);
        if (!piece) return json(400, badRequest);
        if (failure === "upload-stops") {
          const half = (piece.end - upload.got) / 2;
          const got = upload.got + Math.floor(half / PIECE) * PIECE;
          await save({ ...upload, got });
          return soFar(got);
        }
        if (!piece.isLast) {
          await save({ ...upload, got: piece.end });
          return soFar(piece.end);
        }
        const done: Session = {
          ...upload,
          got: piece.end,
          state: "done",
          fileId: await arrive(tx, upload, piece.end),
        };
        await save(done);
        return finished(tx, done);
      })();
      return { response, origin: upload?.origin };
    });
    if (failure === "upload-stops" || failure === "upload-answer-lost")
      loseAnswer();
    if (origin) {
      response.headers.set("access-control-allow-origin", origin);
      response.headers.set("access-control-expose-headers", "Range");
    }
    return response;
  }

  /** The whole file is there: a new one, or new content in the same one. */
  async function arrive(
    tx: Database,
    { fileId, file, email }: Session,
    size: number,
  ): Promise<string> {
    const at = now().toISOString();
    const was = fileId === null ? null : await find(tx, fileId);
    const folder = was ? null : await find(tx, file.parents[0] ?? "");
    const saved: MadeUpDriveFile = was
      ? { ...was, mimeType: file.mimeType, size, modifiedTime: at }
      : {
          ...file,
          id: `1${randomBytes(24).toString("base64url")}`,
          owner: folder?.driveId ? null : email,
          driveId: folder?.driveId ?? null,
          readers: [],
          trashed: false,
          anyone: false,
          size,
          createdTime: at,
          modifiedTime: at,
          given: [email],
        };
    await keepFile(tx, saved);
    return saved.id;
  }

  async function finished(tx: Database, { fileId }: Session) {
    const file = await find(tx, fileId!);
    return file
      ? json(200, chosen(file, null, null))
      : about(fileId!, 404, notFound);
  }

  /** The page someone who isn't signed in gets. */
  async function page(request: Request, url: URL): Promise<Response> {
    if (request.method !== "GET") throw unknown(`${request.method} ${url}`);
    if (url.href.startsWith(SIGN_IN)) return html(200, "Sign in");
    const isPicture = url.pathname === "/thumbnail";
    const id =
      /^\/(?:file|document|spreadsheets|presentation)\/d\/([^/]+)(?:\/|$)/.exec(
        url.pathname,
      )?.[1] ??
      /^\/drive\/folders\/([^/]+)$/.exec(url.pathname)?.[1] ??
      (isPicture || ["/open", "/uc"].includes(url.pathname)
        ? url.searchParams.get("id")
        : null);
    if (!id) throw unknown(`the page ${url.pathname}`);
    const file = await find(await store.tables(), decodeURIComponent(id));
    if (isPicture)
      return file?.anyone && file.mimeType !== FOLDER
        ? new Response(new Uint8Array(PICTURE), {
            headers: { "content-type": "image/png" },
          })
        : html(404, "Not found");
    if (!file) return html(404, "Not found");
    if (file.anyone) return html(200, file.name);
    return new Response(null, {
      status: 302,
      headers: {
        location: `${SIGN_IN}identifier?${new URLSearchParams({ continue: url.href })}`,
      },
    });
  }

  /** A file as HQ sees it with this account or the API key, or null. */
  async function visible(
    tx: Database,
    id: string,
    email: string | null,
    query: URLSearchParams,
  ): Promise<MadeUpDriveFile | null> {
    const file = await find(tx, id);
    if (!file) return null;
    if (file.driveId && query.get("supportsAllDrives") !== "true") return null;
    const isSeen =
      email === null
        ? file.anyone
        : file.given.includes(email) && maySee(file, email);
    return isSeen ? file : null;
  }

  async function find(
    db: Database,
    id: string,
  ): Promise<MadeUpDriveFile | null> {
    const [row] = await db
      .select({ data: kept.data })
      .from(kept)
      .where(and(eq(kept.kind, FILE), eq(kept.id, id)));
    return row ? { ...(row.data as KeptFile), id } : null;
  }

  async function everyFile(db: Database): Promise<MadeUpDriveFile[]> {
    const rows = await db
      .select({ id: kept.id, data: kept.data })
      .from(kept)
      .where(eq(kept.kind, FILE))
      .orderBy(asc(kept.at), asc(kept.id));
    return rows.map(({ id, data }) => ({ ...(data as KeptFile), id }));
  }

  const keepFile = (tx: Database, { id, ...file }: MadeUpDriveFile) =>
    keepIn(tx, FILE, id, new Date(file.createdTime), file, KEPT_DAYS);

  /** Makes up what's in someone's Drive, the first time and once it's deleted. */
  const fill = (email: string) =>
    store.alone(async (tx) => {
      for (const file of madeUpFor(email))
        if (!(await find(tx, file.id))) await keepFile(tx, file);
    });

  /** Whose short permission a page has. */
  async function holder(token: string): Promise<string> {
    const who = await signIn.accessWith(token);
    if (!who || !allows(who, "drive.file"))
      throw new Error("That permission doesn't open the picker.");
    return who.email;
  }

  return {
    answer,
    /** Whether an address is Drive's, or one of its pages. */
    has: (url: string) =>
      [API, UPLOADS, ...PAGES.map((one) => `${one}/`), SIGN_IN].some((start) =>
        url.startsWith(start),
      ),
    /** Whether a browser sends files to it. */
    isUploadAddress,

    /** The files HQ made or was given. */
    files: async () =>
      (await everyFile(await store.tables())).filter(
        ({ given }) => given.length > 0,
      ),
    file: async (id: string) => find(await store.tables(), id),

    /** Links to paste in HQ: one that opens for anyone and one that doesn't. */
    async links() {
      await fill(LINKS_OF);
      const files = await everyFile(await store.tables());
      return ["Handbook.pdf", "Budget"].flatMap((name) => {
        const file = files.find(
          (one) => one.name === name && one.owner === LINKS_OF,
        );
        return file ? [{ name, url: linkTo(file), anyone: file.anyone }] : [];
      });
    },

    /** What someone does to a file in Drive itself. */
    change: (id: string, change: DriveChange) =>
      store.alone(async (tx) => {
        const file = await find(tx, id);
        if (!file) throw new Error("There's no such file.");
        if (change === "delete") {
          await tx
            .delete(kept)
            .where(and(eq(kept.kind, FILE), eq(kept.id, id)));
          return;
        }
        await keepFile(tx, { ...file, ...DRIVE_CHANGES[change] });
      }),

    /** What the picker's window does, in the person's browser. */
    picker: {
      script: PICKER_SCRIPT,

      async signIn(asked: { clientId: string; scope: string; email: string }) {
        const given = await signIn.giveToPage(asked);
        await fill(await holder(given.access_token));
        return given;
      },

      async list({ token, lists }: { token: string; lists: PickerList }) {
        const email = await holder(token);
        return (await everyFile(await store.tables()))
          .filter(
            (file) =>
              !file.trashed &&
              // A link someone was sent isn't in their Drive.
              (mayChange(file, email) || file.readers.includes(email)) &&
              LISTS[lists](file),
          )
          .map((file) => ({ ...picked(file), driveId: file.driveId }));
      },

      /** Gives the file to the app with this number, which has to be HQ's. */
      async pick(asked: { token: string; appId: string; id: string }) {
        const email = await holder(asked.token);
        return store.alone(async (tx) => {
          const file = await find(tx, asked.id);
          if (!file || !maySee(file, email))
            throw new Error("There's no such file.");
          const isHqs =
            asked.appId === env.GOOGLE_INTERNAL_CLIENT_ID?.split("-")[0];
          if (isHqs && !file.given.includes(email))
            await keepFile(tx, { ...file, given: [...file.given, email] });
          return picked(file);
        });
      },
    },
  };
}

const DRIVE_CHANGES = {
  trash: { trashed: true },
  restore: { trashed: false },
  share: { anyone: true },
  unshare: { anyone: false },
} satisfies Record<string, Partial<KeptFile>>;
export type DriveChange = keyof typeof DRIVE_CHANGES | "delete";

const mayChange = (file: KeptFile, email: string | null) =>
  email !== null && (file.driveId !== null || file.owner === email);
const maySee = (file: KeptFile, email: string) =>
  mayChange(file, email) || file.readers.includes(email) || file.anyone;

const typeOf = ({ request }: Call) =>
  request.headers.get("x-upload-content-type");

/** HQ's own marks after a change: null takes one away. */
function marked(
  before: Record<string, string>,
  changes: unknown,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries({ ...before, ...(changes as object | undefined) }).filter(
      ([, value]) => value !== null,
    ),
  );
}

const soFar = (got: number) =>
  new Response(null, {
    status: 308,
    ...(got > 0 && { headers: { range: `bytes=0-${got - 1}` } }),
  });

/** Where a piece ends, or null when Google wouldn't take it. */
function pieceOf(
  { headers }: Request,
  arrived: number,
  { got, size }: Session,
): { end: number; isLast: boolean } | null {
  // The start of a big file is all that HQ's own address passes on, so the
  // length the browser gave counts for more than what's here.
  const length = Number(headers.get("content-length") ?? arrived);
  const range = headers.get("content-range");
  const [, first, last, total] =
    /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range ?? "") ?? [];
  if (range !== null && total === undefined) return null;
  const from = Number(first ?? 0);
  const end = last === undefined ? length : Number(last) + 1;
  const all = Number(total ?? length);
  const isLast = end === all;
  return from === got &&
    end - from === length &&
    end <= all &&
    (size === null || size === all) &&
    (isLast || length % PIECE === 0)
    ? { end, isLast }
    : null;
}

/** The parts of a file that were asked for, or Google's few without `fields`. */
function chosen(
  file: MadeUpDriveFile,
  email: string | null,
  fields: string | null,
): Record<string, unknown> {
  const whole: Record<string, unknown> = {
    kind: "drive#file",
    id: file.id,
    name: file.name,
    mimeType: file.mimeType,
    resourceKey: undefined,
    parents: file.parents,
    owners:
      file.owner === null
        ? undefined
        : [
            {
              kind: "drive#user",
              displayName: nameOf(file.owner),
              me: file.owner === email,
              emailAddress: file.owner,
            },
          ],
    driveId: file.driveId ?? undefined,
    createdTime: file.createdTime,
    modifiedTime: file.modifiedTime,
    trashed: file.trashed,
    size: file.size === null ? undefined : String(file.size),
    // Only the app that wrote them reads these, and never with an API key.
    appProperties:
      email !== null && Object.keys(file.appProperties).length > 0
        ? file.appProperties
        : undefined,
  };
  return partOf(whole, fields ?? "kind,id,name,mimeType");
}

/** `name,owners(emailAddress)`: the parts of something with these names. */
function partOf(
  whole: Record<string, unknown>,
  fields: string,
): Record<string, unknown> {
  const part: Record<string, unknown> = {};
  for (const field of fields.split(/,(?![^(]*\))/)) {
    const [, name = "", inner] =
      /^(\w+)(?:\((.+)\))?$/.exec(field.trim()) ?? [];
    if (!Object.hasOwn(whole, name)) throw unknown(`a file's "${field}"`);
    const value = whole[name];
    part[name] =
      inner && Array.isArray(value)
        ? value.map((one) => partOf(one, inner))
        : value;
  }
  return part;
}

const linkTo = ({ id, mimeType }: MadeUpDriveFile) =>
  mimeType === FOLDER
    ? `https://drive.google.com/drive/folders/${id}`
    : mimeType === DOC
      ? `https://docs.google.com/document/d/${id}/edit?usp=drive_web`
      : mimeType === SHEET
        ? `https://docs.google.com/spreadsheets/d/${id}/edit?usp=drive_web`
        : `https://drive.google.com/file/d/${id}/view?usp=drive_web`;

const picked = (file: MadeUpDriveFile) => ({
  id: file.id,
  name: file.name,
  mimeType: file.mimeType,
  url: linkTo(file),
});

const html = (status: number, title: string) => {
  const words = title
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;");
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${words} - Google Drive</title><meta property="og:title" content="${words}"></head><body><p>Mock Google Drive: ${words}</p></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8" } },
  );
};

/** What's in everyone's Drive before they do anything. */
function madeUpFor(email: string): MadeUpDriveFile[] {
  const theirs = createHash("sha256").update(email).digest("hex").slice(0, 12);
  const at = now().toISOString();
  const file = (
    name: string,
    mimeType: string,
    more: Partial<MadeUpDriveFile> = {},
  ): MadeUpDriveFile => ({
    id: `made-up-${name.toLowerCase().replace(/[^a-z]+/g, "-")}-${theirs}`,
    name,
    mimeType,
    owner: email,
    driveId: null,
    readers: [],
    parents: [],
    trashed: false,
    anyone: false,
    size: null,
    appProperties: {},
    createdTime: at,
    modifiedTime: at,
    given: [],
    ...more,
  });
  return [
    file("Budget", SHEET),
    file("Minutes", DOC),
    file("Handbook.pdf", "application/pdf", { anyone: true, size: 48_213 }),
    file("Someone else's plan", DOC, {
      owner: "someone.else@example.test",
      readers: [email],
    }),
    file("HQ uploads", FOLDER),
    // The same one for everybody, in the chapter's shared drive.
    file("Chapter files", FOLDER, {
      id: "made-up-chapter-files",
      owner: null,
      driveId: SHARED_DRIVE,
      parents: [SHARED_DRIVE],
    }),
  ];
}

/** The failures that can happen to a call. */
function whatCanFail(
  kind: Kind,
  withKey: boolean,
): FailureOf<typeof SERVICE>[] {
  return [
    "refused",
    "drive-off",
    "too-many",
    "not-found",
    "down",
    "slow",
    ...(withKey
      ? []
      : ([
          "permission-missing",
          "sign-in-refused",
          "not-given",
          "apps-off",
        ] as const)),
    ...(kind === "read" ? [] : (["may-not-change"] as const)),
    ...(kind === "share" ? (["sharing-too-fast"] as const) : []),
    ...(kind === "upload" || kind === "version"
      ? (["drive-full"] as const)
      : []),
    ...(kind === "upload" ? (["shared-drive-full"] as const) : []),
  ];
}
