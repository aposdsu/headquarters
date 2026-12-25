// A fake Google for the end-to-end tests. Not a test file. Run with
//   PORT=3103 node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/acceptance/fake-google-server.ts
// Playwright starts it (playwright.config.ts) and waits on GET /__fake/health.
// The app talks to it instead of Google when GOOGLE_TEST_URL points here.
//
// Google's side, with Google's paths:
//   GET  /o/oauth2/v2/auth             the consent screen (a "Google account" field, "Allow", "Cancel"; for
//        HQ's internal client, a ticked box for each permission, and a box left unticked is left out of
//        the token answer's `scope`, with nothing else to say so, as Google does)
//   POST /token                        authorization_code and refresh_token grants
//   POST /revoke                       given a refresh or access token, ends every token its account has given
//        that project (the members' client and the internal one are two projects), as Google does; a token
//        given afterwards works
//   GET  /v1/userinfo, /oauth2/v3/userinfo   the signed-in account's email and name
//   GET  /calendar/v3/users/me/calendarList
//   GET  /calendar/v3/calendars/{id}/events   with the calendar's name (`summary`),
//        `timeZone` and a `nextSyncToken` (a read with a syncToken finds nothing
//        new); 404 for a calendar the account can't see. {id} is its address, or
//        "primary" for the account's main calendar, the first one
//   POST /calendar/v3/calendars/{id}/events   adds the event the caller sent (id, summary,
//        description, start, end, iCalUID) to that calendar; 409 for an id already there
//   PUT, PATCH, DELETE .../events/{eventId}   change or remove it; 404 when it isn't there
// Sign in with Google uses the same consent screen with the openid, email and
// profile scopes (shown by their own names), and the token answer carries an id
// token with the account's email and name. The consent screen's "Google
// account" is the address that signs in.
// Everything is kept per Google account address (use addresses on example.com),
// so tests running in parallel never share state. The tests' control API:
//   POST /__fake/set       {address, calendars: [{id, name, events: [{title, start, end}]}]}
//                          start/end: an ISO date-time, or yyyy-mm-dd for all-day
//   POST /__fake/mode      {address, mode: "ok" | "hang" | "500"} for calendar reads
//   GET  /__fake/auth-requests?address=   query strings of the consent requests that address answered
//   GET  /__fake/revoked?address=         refresh tokens that address had revoked
//   GET  /__fake/reads?address=           how many event reads the address has had
//   GET  /__fake/events?address=&calendar=   the events in that calendar (default: the primary),
//                                         as {id, title, description, iCalUID, start, end}
// An event in /__fake/set may also carry id, description and iCalUID; Google
// reads give them back.
//   POST /__fake/ended     {address, ended} while ended, Google refuses the address's refresh tokens
//   POST /__fake/grant     {address, scopes} what HQ's internal client holds for that account
// A call by the internal client needs the permission Google asks for it, or gets Google's 403. It holds what
// was asked for on the consent screen; for a token a test stored without one, what the app asks its own
// accounts for; either way /__fake/grant overrides it. Members' tokens aren't checked.
// Unset, an address has one primary calendar named "Personal" and no events.
//
// Drive and Google's file picker (shared files). Drive files are kept by id,
// so tests make ids of their own (33 random characters, as Drive's are):
//   POST /__fake/drive-file {id, name, mimeType?, owner?, anyone?, strangerSees?, trashed?,
//                            resourceKey?, createdTime?, modifiedTime?, shareable?, thumbnail?}
//        mimeType "application/pdf", owner "owner@example.org", anyone true (anyone with the link can view),
//        strangerSees "sign-in" | "request-access" (what a signed-out visitor gets when anyone is false),
//        trashed false, shareable true (false: Google refuses to turn link sharing on),
//        thumbnail "ok" | "none" | "fails" (Google has none, or answers 500 for it)
//   GET  /__fake/drive-file?id=   the file as kept now (so a test sees "anyone" turn on)
//   GET  /__fake/drive-writes?id= every change HQ asked Drive to make to that file, as [{method, path}] (none
//                                 for a rename or removal in HQ)
//   GET  /drive/v3/files/{id}     name, mimeType, resourceKey, owners, createdTime, modifiedTime, trashed,
//                                 thumbnailLink (unless thumbnail is "none"; it points back here);
//                                 needs a Bearer token the fake issued, or a ?key= (a public file read with an API key)
//   POST /drive/v3/files/{id}/permissions   {type: "anyone", role: "reader"}; needs a Bearer token; 403 when not shareable
// A signed-out visitor's view, the pages HQ's link check reads. The app sends reads of drive.google.com and
// docs.google.com here, as it sends hosts ending in .test to the fake web (the real Host and path arrive):
//   /file/d/{id}/view|preview, /document/d/{id}/edit, /spreadsheets/d/{id}/edit, /presentation/d/{id}/edit,
//   /open?id=, /uc?id=
//   anyone       200 with the file's name as <title> and og:title, and the text "Fake Google viewer: <name>"
//                in its body, so the same page is the viewer a preview embeds (.../preview)
//   not anyone   302 to https://accounts.google.com/v3/signin/identifier, or 403 "You need access" (request-access)
//   missing or trashed   404
// Google's viewer and thumbnails, what a preview and the list's pictures read (all axe-clean pages and PNGs):
//   /file/d/{id}/preview, /document/d/{id}/preview, ...   the viewer of a Drive file (above)
//   GET /viewer?url=<address>&embedded=true, GET /gview?url=...   the viewer of a PDF kept somewhere else
//        (docs.google.com/viewer, docs.google.com/gview), "Fake Google viewer: <the file's name in the address>"
//   GET /thumbnail?id={id}        Google's thumbnail of a Drive file (drive.google.com/thumbnail): a 40x30 PNG
//   GET /fake-thumbnail/{id}=s220 the same picture, where a files.get answer's thumbnailLink points
//        (404 when the file's thumbnail is "none", 500 when it is "fails")
//   GET /__fake/thumbnail-requests?id=   how many times either route was asked for that file
//   POST /__fake/hold {kind: "viewer" | "thumbnail", key}   from now on, requests for the viewer (key: a Drive
//        file id, or part of a PDF's address) or the thumbnail (key: a Drive file id) wait, however long,
//        until POST /__fake/release {kind, key}. Leaving a request waiting is how a test holds "loading".
// Google's browser scripts, which HQ loads from here instead of Google (googleUrl maps their paths):
//   GET /js/api.js    (apis.google.com/js/api.js)   gapi.load("picker") and google.picker, the file picker
//   GET /gsi/client   (accounts.google.com/gsi/client)  google.accounts.oauth2.initTokenClient, the sign-in for the picker
// What the picker does is set by the test in the page's localStorage, key "fake-google", as JSON:
//   account   who Google has signed in (default: the account HQ suggested with `hint`/`login_hint`)
//   pick      {id, name, mimeType, url, resourceKey?} the file "chosen"; null or missing: the picker is closed
//   blocked   true: the browser blocks Google's sign-in window (the token client's error_callback gets popup_failed_to_open)
// and what happened is in `window.__fakeGoogle` (reset by a reload): tokenRequests [{hint, account, scope}],
// tokens [string], pickers [{title, token, views, folders}]. As in Google's picker, a folder in `pick` can only be
// chosen when a view lets folders be selected (setSelectFolderEnabled(true); `folders` says so); otherwise the
// picker just closes. A token is `picker-<account>-<8 hex>`, good for userinfo
// and the Drive routes above, and nothing else, so no database or server state is needed.
//
// Uploading to Drive as one of HQ's own accounts, with Google's resumable upload. Uploaded files are Drive files
// like the ones above. /__fake/drive-file also takes `parents` (folder ids), `driveId` (the shared drive it's in)
// and `hiddenFromHq` (true: Google answers 404 to HQ's own accounts, as it does for a file HQ neither made nor was
// given; a token from the picker still reads it).
//   POST  /upload/drive/v3/files?uploadType=resumable        {name, parents, mimeType?,
//        appProperties?}: starts a new file
//   PATCH /upload/drive/v3/files/{id}?uploadType=resumable   starts a new version of that file
//        Both need a Bearer token from /token, answer 200 with the session's address in `Location` (on this server,
//        /upload/drive/v3/files?uploadType=resumable&upload_id=...) and keep the Origin header they were sent. 404
//        for a parent folder or file the account can't see. X-Upload-Content-Length and -Type, when sent, are what
//        the session then takes: other bytes are refused with 400.
//   PUT   <session>   the bytes, whole or in pieces with Content-Range (each piece but the last a multiple of
//        256 KiB): 308 with `Range: bytes=0-<last>` until the last byte, then 200 with {id, name, mimeType}.
//        `Content-Range: bytes */<total>` and no body asks how far it got: 308 (no Range when nothing arrived), or
//        200 with the file once it's done. A piece that doesn't start where the last one ended is 400.
//   DELETE <session>  gives the upload up: 499, and 404 from then on. Bytes that arrived make no file.
//   OPTIONS <session> and every answer above carry Access-Control-Allow-Origin with the Origin the session was
//        started with, and none when it had none, so the browser can only upload to a session HQ's server started
//        with HQ's address. `Range` is exposed.
//   PATCH /drive/v3/files/{id}   {trashed?, name?, appProperties?}: the app's own marks on a file. Keys are merged into
//        what's there, and a null value takes its key away. files.get answers them only when `fields` names them.
//   DELETE /drive/v3/files/{id}  deletes for good: 403 in a shared drive, where only its managers may (HQ's files
//        account is a content manager, which may move a file to the trash), 204 elsewhere
//   Files in a shared drive (driveId) are 404 to any API call without supportsAllDrives=true, as Google's are. Reads
//   of them give `driveId` and `parents`, and no owners.
// The control API for uploads:
//   GET  /__fake/uploads?name=   the sessions whose file name contains it (or whose file has that id), oldest first:
//        [{id, name, fileId (null until a new file is finished), version (true for a new version), parents, startedBy,
//        origin, declaredLength, declaredType, received, state: "open" | "done" | "cancelled",
//        puts: [{start, end, total}]}]
//   GET  /__fake/drive-file?id=  also gives an uploaded file's `size` and `sha256`
//   POST /__fake/upload-mode {key, mode, after?}   for sessions and files whose name contains `key` or whose id is it:
//        "stop"         the connection drops once `after` bytes arrived (whole 256 KiB pieces are kept), and every
//                       later request to the session is dropped too
//        "hold"         the upload waits, unfinished, once `after` bytes arrived, however long
//        "unavailable"  Google answers 503: starting a session, and reading, sharing or changing the file
//        "sharing-too-fast"  Google refuses to share the file with its 403 sharingRateLimitExceeded
//        "ok"           back to normal; a held upload goes on
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { allows, INSUFFICIENT, NEEDS } from "./fake-google-scopes.ts";
import { solidPng } from "./test-files.ts";

type Event = {
  title: string;
  start: string;
  end: string;
  id?: string;
  description?: string;
  iCalUID?: string;
  location?: string;
};
type Calendar = { id: string; name: string; events: Event[] };
type Account = {
  calendars: Calendar[] | null;
  mode: "ok" | "hang" | "500";
  authRequests: string[];
  revoked: string[];
  reads: number;
  tokenCalls: number;
};

// Two OAuth clients, as HQ has two Google projects: members' calendar
// connections use one, and HQ's own accounts (sending email, the calendar
// account) connect through the internal one.
const CLIENTS: Record<string, string> = {
  "e2e-members-client": "e2e-members-secret",
  "e2e-internal-client": "e2e-internal-secret",
};
const accounts = new Map<string, Account>();
const codes = new Map<string, string>(); // code -> address
const codeScopes = new Map<string, string>(); // code -> scopes asked for
const accessTokens = new Map<string, string>(); // access token -> address
/** Whose a token is: the account, and the client (one per Google project) it was given to. */
type Grant = { address: string; client: string };
const accessClients = new Map<string, string>(); // access token -> client
const refreshTokens = new Map<string, Grant>();
const revokedTokens = new Set<string>();
/** Addresses whose refresh tokens are refused until /__fake/ended says otherwise. */
const endedAddresses = new Set<string>();
const accessScopes = new Map<string, string[]>(); // the internal client's access tokens
const consented = new Map<string, string[]>(); // refresh token -> asked for at consent
const grants = new Map<string, string[]>(); // address -> set by /__fake/grant

/** Everything the app asks any of its own accounts for. */
async function askedByTheApp(): Promise<string[]> {
  const { GOOGLE_ACCOUNTS } = await import("../../server/google/accounts.ts");
  return Object.values(GOOGLE_ACCOUNTS).flatMap((a) => a.scopes);
}

/** Answers Google's 403 when the call's token lacks every one of `needs`. */
function refused(req: IncomingMessage, res: ServerResponse, needs: string[]) {
  const token = (req.headers.authorization ?? "").replace(/^Bearer /, "");
  const scopes = accessScopes.get(token);
  if (!scopes || allows(scopes, needs)) return false;
  send(res, 403, INSUFFICIENT);
  return true;
}

/**
 * The refresh token for a new sign-in: "refresh-<address>", with a number after
 * it once that one has been revoked or belongs to the other project.
 */
function newRefreshToken(address: string, client: string): string {
  const base = `refresh-${address}`;
  let token = base;
  for (let n = 2; ; n++) {
    const taken = refreshTokens.get(token);
    if (!revokedTokens.has(token) && (!taken || taken.client === client)) break;
    token = `${base}~${n}`;
  }
  refreshTokens.set(token, { address, client });
  return token;
}

/** Ends every token the account has given this project. */
function endGrants({ address, client }: Grant) {
  for (const [token, grant] of refreshTokens)
    if (grant.address === address && grant.client === client)
      revokedTokens.add(token);
  for (const [token, owner] of accessTokens)
    if (owner === address && accessClients.get(token) === client) {
      accessTokens.delete(token);
      accessClients.delete(token);
    }
}

const account = (address: string): Account => {
  let a = accounts.get(address);
  if (!a) {
    a = {
      calendars: null,
      mode: "ok",
      authRequests: [],
      revoked: [],
      reads: 0,
      tokenCalls: 0,
    };
    accounts.set(address, a);
  }
  return a;
};

const send = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
const html = (res: ServerResponse, body: string) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign in - Google Accounts</title></head><body><main>${body}</main></body></html>`,
  );
};
const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

async function readBody(req: IncomingMessage): Promise<string> {
  let text = "";
  for await (const chunk of req) text += chunk;
  return text;
}

function bearerAddress(req: IncomingMessage): string | null {
  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
  if (!token) return null;
  // A token the fake picker's sign-in made in the browser (see the header).
  const picked = /^picker-(.+)-[0-9a-f]{8}$/.exec(token)?.[1];
  return accessTokens.get(token) ?? picked ?? null;
}

type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  owner: string;
  anyone: boolean;
  strangerSees: "sign-in" | "request-access";
  trashed: boolean;
  resourceKey?: string;
  createdTime: string;
  modifiedTime: string;
  shareable: boolean;
  thumbnail: "ok" | "none" | "fails";
  /** The folders it's in, and its shared drive. */
  parents?: string[];
  driveId?: string;
  hiddenFromHq?: boolean;
  /** Set for uploaded files. */
  size?: number;
  sha256?: string;
  appProperties?: Record<string, string>;
};
const driveFiles = new Map<string, DriveFile>();
/** What HQ asked Drive to change, by file id. */
const driveWrites = new Map<string, { method: string; path: string }[]>();
const thumbnailRequests = new Map<string, number>();
// Keys whose requests wait ("viewer:<key>", "thumbnail:<key>"), with who waits.
const held = new Map<string, Set<() => void>>();

/**
 * Waits while `subject` (a file id, or a PDF's address) contains a key a test
 * holds. False when the browser gave up waiting, so the caller sends nothing.
 */
async function holdIfHeld(
  res: ServerResponse,
  kind: "viewer" | "thumbnail",
  subject: string,
): Promise<boolean> {
  const key = [...held.keys()].find(
    (k) =>
      k.startsWith(`${kind}:`) && subject.includes(k.slice(kind.length + 1)),
  );
  if (!key) return true;
  await new Promise<void>((resolve) => {
    held.get(key)!.add(resolve);
    res.on("close", resolve);
  });
  return !res.destroyed;
}

// ---- resumable uploads (see the header)

const FOLDER = "application/vnd.google-apps.folder";
/** Google takes a piece of an upload only in multiples of this, except the last. */
const PIECE = 256 * 1024;
const SESSION_PATH = "/upload/drive/v3/files";

type Upload = {
  id: string;
  name: string;
  fileId: string | null;
  version: boolean;
  parents: string[];
  appProperties: Record<string, string | null>;
  startedBy: string;
  origin: string | null;
  declaredLength: number | null;
  declaredType: string | null;
  content: Buffer;
  state: "open" | "done" | "cancelled";
  puts: { start: number; end: number; total: number }[];
};
const uploads = new Map<string, Upload>();

type UploadMode = {
  mode: "stop" | "hold" | "unavailable" | "sharing-too-fast";
  after: number;
  waiting: Set<() => void>;
};
const uploadModes = new Map<string, UploadMode>();
/** The mode a test set for this file or session, by part of its name or its id. */
const modeFor = (name: string, id: string | null) =>
  [...uploadModes].find(([key]) => name.includes(key) || key === id)?.[1];

/** Drive's published answer when it won't share any more just yet. */
const SHARING_TOO_FAST = {
  error: {
    errors: [
      {
        domain: "global",
        message:
          'Rate limit exceeded. User message: "These item(s) could not be shared because a rate limit was exceeded: filename',
        reason: "sharingRateLimitExceeded",
      },
    ],
    code: 403,
    message: "Rate Limit Exceeded",
  },
};

const notFound = (res: ServerResponse) =>
  send(res, 404, { error: { code: 404, message: "File not found." } });
const unavailable = (res: ServerResponse) =>
  send(res, 503, { error: { code: 503, message: "Backend Error" } });

/** Merges an app's marks into the file's: null takes a key away. */
function markFile(file: DriveFile, given: Record<string, string | null> = {}) {
  const marks = { ...file.appProperties };
  for (const [key, value] of Object.entries(given))
    if (value === null) delete marks[key];
    else marks[key] = value;
  if (Object.keys(marks).length) file.appProperties = marks;
  else delete file.appProperties;
}

/** Whether the call can see the file, the way Drive decides it for HQ's own accounts. */
function canSee(file: DriveFile, url: URL, hqsOwn: boolean): boolean {
  if (file.driveId && url.searchParams.get("supportsAllDrives") !== "true")
    return false;
  return !(hqsOwn && file.hiddenFromHq);
}

const header = (req: IncomingMessage, name: string) => {
  const value = req.headers[name];
  return (Array.isArray(value) ? value[0] : value) ?? null;
};

/** Starts a session: a new file, or a new version of `fileId`. */
async function startUpload(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  fileId: string | null,
) {
  const text = await readBody(req);
  const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1];
  const startedBy = accessTokens.get(token ?? "");
  if (!startedBy) return send(res, 401, { error: "unauthorized" });
  if (refused(req, res, NEEDS.drive)) return;
  if (url.searchParams.get("uploadType") !== "resumable")
    return send(res, 400, { error: "only resumable uploads" });
  const meta = (text ? JSON.parse(text) : {}) as {
    name?: string;
    parents?: string[];
    mimeType?: string;
    appProperties?: Record<string, string | null>;
  };
  const was = fileId === null ? null : driveFiles.get(fileId);
  const name = meta.name ?? was?.name ?? "Untitled";
  if (modeFor(name, fileId)?.mode === "unavailable") return unavailable(res);
  if (fileId !== null && (!was || was.trashed || !canSee(was, url, true)))
    return notFound(res);
  const parents = was ? (was.parents ?? []) : (meta.parents ?? []);
  if (fileId === null)
    for (const id of parents) {
      const folder = driveFiles.get(id);
      if (
        !folder ||
        folder.trashed ||
        folder.mimeType !== FOLDER ||
        !canSee(folder, url, true)
      )
        return notFound(res);
    }
  const length = header(req, "x-upload-content-length");
  const upload: Upload = {
    id: randomUUID().replace(/-/g, ""),
    name,
    fileId,
    version: fileId !== null,
    parents,
    appProperties: meta.appProperties ?? {},
    startedBy,
    origin: header(req, "origin"),
    declaredLength: length === null ? null : Number(length),
    declaredType: header(req, "x-upload-content-type") ?? meta.mimeType ?? null,
    content: Buffer.alloc(0),
    state: "open",
    puts: [],
  };
  uploads.set(upload.id, upload);
  res.writeHead(200, {
    location: `http://${req.headers.host}${SESSION_PATH}?uploadType=resumable&upload_id=${upload.id}`,
    "x-guploader-uploadid": upload.id,
    ...corsFor(upload),
  });
  res.end();
}

/** What lets a page on the session's Origin, and no other, talk to it. */
const corsFor = (upload: Upload): Record<string, string> =>
  upload.origin
    ? {
        "access-control-allow-origin": upload.origin,
        "access-control-expose-headers":
          "Content-Length, Content-Type, Location, Range, X-GUploader-UploadID",
        vary: "Origin",
      }
    : {};

/** The finished upload as a Drive file: a new one, or new content in the same one. */
function finishUpload(upload: Upload): DriveFile {
  const now = new Date().toISOString();
  const content = {
    size: upload.content.length,
    sha256: createHash("sha256").update(upload.content).digest("hex"),
    modifiedTime: now,
  };
  let file = upload.fileId ? driveFiles.get(upload.fileId) : undefined;
  const mimeType =
    upload.declaredType ?? file?.mimeType ?? "application/octet-stream";
  if (file) Object.assign(file, content, { mimeType, name: upload.name });
  else {
    const id = `1${randomUUID().replace(/-/g, "")}`;
    const driveId = driveFiles.get(upload.parents[0] ?? "")?.driveId;
    file = {
      id,
      name: upload.name,
      mimeType,
      owner: upload.startedBy,
      anyone: false,
      strangerSees: "sign-in",
      trashed: false,
      resourceKey: `0-${randomUUID().slice(0, 13)}`,
      createdTime: now,
      shareable: true,
      thumbnail: "ok",
      parents: upload.parents,
      ...(driveId ? { driveId } : {}),
      ...content,
    };
    driveFiles.set(id, file);
    upload.fileId = id;
  }
  markFile(file, upload.appProperties);
  upload.state = "done";
  return file;
}

/** Anything sent to a session's own address. */
async function talkToSession(
  req: IncomingMessage,
  res: ServerResponse,
  upload: Upload,
) {
  const cors = corsFor(upload);
  const answer = (
    status: number,
    body?: unknown,
    headers: Record<string, string> = {},
  ) => {
    if (res.destroyed) return;
    res.writeHead(status, {
      ...cors,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const soFar = () =>
    answer(
      308,
      undefined,
      upload.content.length
        ? { range: `bytes=0-${upload.content.length - 1}` }
        : {},
    );
  const done = () => {
    const file = driveFiles.get(upload.fileId ?? "");
    answer(200, {
      kind: "drive#file",
      id: upload.fileId,
      name: file?.name ?? upload.name,
      mimeType: file?.mimeType,
    });
  };
  const mode = () => modeFor(upload.name, upload.fileId);
  const dropped = () => {
    const now = mode();
    return now?.mode === "stop" && upload.content.length + PIECE > now.after;
  };

  // The connection is down: the browser hears nothing at all.
  if (dropped() && upload.state === "open") return void req.socket.destroy();
  if (req.method === "OPTIONS")
    return answer(204, undefined, {
      "access-control-allow-methods": "PUT, POST, GET, DELETE, OPTIONS",
      "access-control-allow-headers":
        header(req, "access-control-request-headers") ?? "",
    });
  if (upload.state === "cancelled")
    return answer(404, { error: { code: 404, message: "No such upload." } });
  if (req.method === "DELETE") {
    if (upload.state === "open") {
      upload.state = "cancelled";
      return answer(499);
    }
    return answer(400, { error: "the upload is finished" });
  }
  if (req.method !== "PUT") return answer(405);

  const range = header(req, "content-range") ?? "";
  if (/^bytes \*\/(\d+|\*)$/.test(range)) {
    req.resume();
    return upload.state === "done" ? done() : soFar();
  }
  if (upload.state === "done") {
    req.resume();
    return done();
  }
  const given = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
  const length = Number(header(req, "content-length") ?? "0");
  const [start, end, total] = given
    ? [Number(given[1]), Number(given[2]), Number(given[3])]
    : [0, length - 1, length];
  const last = end + 1 === total;
  if (
    start !== upload.content.length ||
    end + 1 > total ||
    (!last && (end + 1 - start) % PIECE !== 0) ||
    (upload.declaredLength !== null && upload.declaredLength !== total)
  ) {
    req.resume();
    return answer(400, { error: { code: 400, message: "Bad range." } });
  }
  upload.puts.push({ start, end, total });

  const chunks: Buffer[] = [];
  let got = 0;
  /** Keeps the whole pieces that arrived, as Google does when a connection drops. */
  const keepWhole = (upTo: number) => {
    if (upload.state !== "open") return;
    const all = Buffer.concat([upload.content, ...chunks]);
    const kept = Math.floor(Math.min(all.length, upTo) / PIECE) * PIECE;
    upload.content = all.subarray(0, Math.max(kept, start));
  };
  try {
    for await (const chunk of req) {
      chunks.push(chunk as Buffer);
      got += (chunk as Buffer).length;
      const now = mode();
      if (!now || start + got < now.after) continue;
      if (now.mode === "stop") {
        keepWhole(now.after);
        return void req.socket.destroy();
      }
      if (now.mode === "hold" && !res.destroyed)
        await new Promise<void>((resolve) => {
          now.waiting.add(resolve);
          res.on("close", resolve);
        });
    }
  } catch {
    // The browser went away partway through.
    return keepWhole(Infinity);
  }
  if (res.destroyed) return keepWhole(Infinity);
  // Given up while it was held.
  if ((upload.state as string) === "cancelled") return answer(404, {});
  if (got !== end + 1 - start)
    return answer(400, { error: { code: 400, message: "Bad length." } });
  upload.content = Buffer.concat([upload.content, ...chunks]);
  if (!last) return soFar();
  finishUpload(upload);
  done();
}

const THUMBNAIL = solidPng(40, 30, [220, 120, 40]);
const sendThumbnail = async (res: ServerResponse, id: string) => {
  thumbnailRequests.set(id, (thumbnailRequests.get(id) ?? 0) + 1);
  const file = driveFiles.get(id);
  if (!file || file.trashed || file.thumbnail === "none") {
    res.writeHead(404);
    return void res.end();
  }
  if (file.thumbnail === "fails") {
    res.writeHead(500);
    return void res.end();
  }
  if (!(await holdIfHeld(res, "thumbnail", id))) return;
  res.writeHead(200, { "content-type": "image/png" });
  res.end(THUMBNAIL);
};

/** A page a visitor, or an iframe in a preview, gets for a file anyone can open. */
const filePage = (name: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escape(name)} - Google Drive</title><meta property="og:title" content="${escape(name)}"><meta property="og:site_name" content="Google Drive"></head><body><main><h1>${escape(name)}</h1><p>Fake Google viewer: ${escape(name)}</p></main></body></html>`;

const STRANGER_PATH =
  /^\/(?:file\/d|document\/d|spreadsheets\/d|presentation\/d)\/([^/]+)\/(?:view|preview|edit)$/;

const PICKER_SCRIPTS = `
(() => {
  const config = () => {
    try { return JSON.parse(localStorage.getItem("fake-google") || "{}"); } catch { return {}; }
  };
  const log = (window.__fakeGoogle = window.__fakeGoogle || { tokenRequests: [], tokens: [], pickers: [] });
  window.google = window.google || {};
  window.gapi = window.gapi || {};
  const random8 = () => Math.random().toString(16).slice(2, 10).padEnd(8, "0");

  google.accounts = google.accounts || {};
  google.accounts.oauth2 = {
    initTokenClient(options) {
      return {
        requestAccessToken(overrides = {}) {
          const settings = config();
          if (settings.blocked) {
            if (options.error_callback) options.error_callback({ type: "popup_failed_to_open" });
            return;
          }
          const hint = overrides.hint || overrides.login_hint || options.hint || options.login_hint || "";
          const account = settings.account || hint;
          const token = "picker-" + account + "-" + random8();
          log.tokenRequests.push({ hint, account, scope: options.scope });
          log.tokens.push(token);
          setTimeout(() => options.callback({
            access_token: token, expires_in: 3599, token_type: "Bearer", scope: options.scope,
          }), 0);
        },
      };
    },
  };

  gapi.load = (name, options) => {
    const done = typeof options === "function" ? options : options && options.callback;
    if (name === "picker") installPicker();
    if (done) setTimeout(done, 0);
  };

  function installPicker() {
    class View { constructor(id) { this.id = id; } }
    const FOLDER = "application/vnd.google-apps.folder";
    for (const method of ["setIncludeFolders", "setEnableDrives", "setMimeTypes", "setMode", "setParent", "setOwnedByMe", "setStarred", "setQuery"])
      View.prototype[method] = function () { return this; };
    View.prototype.setSelectFolderEnabled = function (on) { this.folders = on; return this; };
    class PickerBuilder {
      constructor() { this.settings = { views: [] }; }
      addView(view) { this.settings.views.push(view); return this; }
      setOAuthToken(token) { this.settings.token = token; return this; }
      setTitle(title) { this.settings.title = title; return this; }
      setCallback(callback) { this.settings.callback = callback; return this; }
      build() {
        const settings = this.settings;
        return {
          setVisible(visible) {
            if (!visible) return;
            const folders = settings.views.some((view) => view && view.folders === true);
            log.pickers.push({ title: settings.title, token: settings.token, views: settings.views.length, folders });
            const chosen = config().pick;
            const pick = chosen && chosen.mimeType === FOLDER && !folders ? null : chosen;
            setTimeout(() => settings.callback(pick
              ? { action: "picked", docs: [pick] }
              : { action: "cancel" }), 0);
          },
          dispose() {},
        };
      }
    }
    for (const method of ["setAppId", "setDeveloperKey", "setOrigin", "setLocale", "setSize", "enableFeature", "disableFeature", "setSelectableMimeTypes", "setRelayUrl", "setMaxItems"])
      PickerBuilder.prototype[method] = function () { return this; };
    google.picker = {
      Action: { PICKED: "picked", CANCEL: "cancel" },
      Response: { ACTION: "action", DOCUMENTS: "docs" },
      Document: { ID: "id", NAME: "name", MIME_TYPE: "mimeType", URL: "url", RESOURCE_KEY: "resourceKey", LAST_EDITED_UTC: "lastEditedUtc" },
      ViewId: { DOCS: "all", DOCUMENTS: "documents", SPREADSHEETS: "spreadsheets", PRESENTATIONS: "presentations", PDFS: "pdfs", FOLDERS: "folders" },
      Feature: { SUPPORT_DRIVES: "sdr", MULTISELECT_ENABLED: "multiselect", NAV_HIDDEN: "navhidden" },
      DocsView: View,
      View,
      PickerBuilder,
    };
  }
})();
`;

const SCOPE_NAMES: Record<string, string> = {
  "https://www.googleapis.com/auth/gmail.send": "Send email on your behalf",
  "https://www.googleapis.com/auth/gmail.readonly":
    "View your email messages and settings",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly":
    "See the list of calendars you have access to",
  "https://www.googleapis.com/auth/calendar.events.readonly":
    "See events on all your calendars",
  "https://www.googleapis.com/auth/calendar.events.owned":
    "See, create, change, and delete events on Google calendars you own",
};

/** One permission on the consent screen: a box for HQ's own accounts, but not for who signed in. */
function consentItem(scope: string, client: string | null): string {
  const name = escape(SCOPE_NAMES[scope] ?? scope);
  if (client !== "e2e-internal-client" || !scope.startsWith("https://"))
    return name;
  const value = escape(scope);
  return `<input type="hidden" name="offered" value="${value}"><label><input type="checkbox" name="ticked" value="${value}" checked> ${name}</label>`;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;
  const method = req.method ?? "GET";
  try {
    if (path === "/__fake/health") return send(res, 200, { ok: true });

    // ---- the tests' control API
    if (path === "/__fake/set" && method === "POST") {
      const { address, calendars } = JSON.parse(await readBody(req));
      account(address).calendars = calendars;
      return send(res, 200, {});
    }
    if (path === "/__fake/mode" && method === "POST") {
      const { address, mode } = JSON.parse(await readBody(req));
      account(address).mode = mode;
      return send(res, 200, {});
    }
    if (path === "/__fake/ended" && method === "POST") {
      const { address, ended } = JSON.parse(await readBody(req));
      if (ended) endedAddresses.add(address);
      else endedAddresses.delete(address);
      for (const [token, owner] of accessTokens)
        if (owner === address) accessTokens.delete(token);
      return send(res, 200, {});
    }
    if (path === "/__fake/grant" && method === "POST") {
      const { address, scopes } = JSON.parse(await readBody(req));
      grants.set(address, scopes);
      for (const [token, owner] of accessTokens)
        if (owner === address && accessScopes.has(token))
          accessScopes.set(token, scopes);
      return send(res, 200, {});
    }
    if (path === "/__fake/drive-file" && method === "POST") {
      const given = JSON.parse(await readBody(req));
      const now = new Date().toISOString();
      driveFiles.set(given.id, {
        mimeType: "application/pdf",
        owner: "owner@example.org",
        anyone: true,
        strangerSees: "sign-in",
        trashed: false,
        createdTime: now,
        modifiedTime: now,
        shareable: true,
        thumbnail: "ok",
        ...given,
      });
      return send(res, 200, {});
    }
    if (path === "/__fake/upload-mode" && method === "POST") {
      const { key, mode, after = 0 } = JSON.parse(await readBody(req));
      for (const resume of uploadModes.get(key)?.waiting ?? []) resume();
      uploadModes.delete(key);
      if (mode !== "ok")
        uploadModes.set(key, { mode, after, waiting: new Set() });
      return send(res, 200, {});
    }
    if (path === "/__fake/uploads") {
      const wanted = url.searchParams.get("name") ?? "";
      return send(
        res,
        200,
        [...uploads.values()]
          .filter((u) => u.name.includes(wanted) || u.fileId === wanted)
          .map(({ content, ...u }) => ({ ...u, received: content.length })),
      );
    }
    if (path === "/__fake/hold" || path === "/__fake/release") {
      const { kind, key } = JSON.parse(await readBody(req));
      const name = `${kind}:${key}`;
      if (path === "/__fake/hold") {
        if (!held.has(name)) held.set(name, new Set());
      } else {
        for (const resume of held.get(name) ?? []) resume();
        held.delete(name);
      }
      return send(res, 200, {});
    }
    if (path === "/__fake/drive-writes")
      return send(
        res,
        200,
        driveWrites.get(url.searchParams.get("id") ?? "") ?? [],
      );
    if (path === "/__fake/thumbnail-requests")
      return send(res, 200, {
        count: thumbnailRequests.get(url.searchParams.get("id") ?? "") ?? 0,
      });
    if (path === "/__fake/drive-file" && method === "GET")
      return send(
        res,
        200,
        driveFiles.get(url.searchParams.get("id") ?? "") ?? null,
      );
    const asked = url.searchParams.get("address") ?? "";
    if (path === "/__fake/auth-requests")
      return send(res, 200, account(asked).authRequests);
    if (path === "/__fake/revoked")
      return send(res, 200, account(asked).revoked);
    if (path === "/__fake/events") {
      const a = account(asked);
      const wanted = url.searchParams.get("calendar") ?? asked;
      return send(
        res,
        200,
        (a.calendars ?? []).find((c) => c.id === wanted)?.events ?? [],
      );
    }
    if (path === "/__fake/reads")
      return send(res, 200, { reads: account(asked).reads });

    // ---- the consent screen
    if (path === "/o/oauth2/v2/auth" && method === "GET") {
      const scopes = (url.searchParams.get("scope") ?? "")
        .split(" ")
        .filter(Boolean);
      return html(
        res,
        `<h1>Sign in with Google</h1>
        <p>HQ wants to:</p>
        <form method="post" action="/o/oauth2/v2/auth/decision">
          <ul>${scopes.map((s) => `<li>${consentItem(s, url.searchParams.get("client_id"))}</li>`).join("")}</ul>
          <input type="hidden" name="query" value="${escape(url.search.slice(1))}">
          <label>Google account <input type="text" name="address" autocomplete="off"></label>
          <button type="submit" name="decision" value="allow">Allow</button>
          <button type="submit" name="decision" value="cancel">Cancel</button>
        </form>`,
      );
    }
    if (path === "/o/oauth2/v2/auth/decision" && method === "POST") {
      const form = new URLSearchParams(await readBody(req));
      const query = new URLSearchParams(form.get("query") ?? "");
      const address = (form.get("address") ?? "").trim();
      account(address).authRequests.push(query.toString());
      const back = new URL(query.get("redirect_uri") ?? "http://localhost/");
      if (form.get("decision") === "allow") {
        const code = `code-${randomUUID()}`;
        codes.set(code, address);
        const ticked = form.getAll("ticked");
        const unticked = form
          .getAll("offered")
          .filter((s) => !ticked.includes(s));
        codeScopes.set(
          code,
          (query.get("scope") ?? "")
            .split(" ")
            .filter((s) => !unticked.includes(s))
            .join(" "),
        );
        back.searchParams.set("code", code);
      } else {
        back.searchParams.set("error", "access_denied");
      }
      back.searchParams.set("state", query.get("state") ?? "");
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }

    // ---- tokens
    if (path === "/token" && method === "POST") {
      const form = new URLSearchParams(await readBody(req));
      const clientId = form.get("client_id");
      if (
        clientId !== null &&
        (!(clientId in CLIENTS) ||
          (form.has("client_secret") &&
            form.get("client_secret") !== CLIENTS[clientId]))
      )
        return send(res, 401, { error: "invalid_client" });
      const grant = form.get("grant_type");
      let address: string | undefined;
      let refresh = form.get("refresh_token") ?? "";
      let grantedScope = SCOPE_NAMES_KEYS.join(" ");
      if (grant === "authorization_code") {
        address = codes.get(form.get("code") ?? "");
        grantedScope = codeScopes.get(form.get("code") ?? "") ?? grantedScope;
        codes.delete(form.get("code") ?? "");
        if (!address) return send(res, 400, { error: "invalid_grant" });
        refresh = newRefreshToken(address, clientId ?? "");
      } else if (grant === "refresh_token") {
        // A token the tests stored directly (refresh-<address>) was never issued here, but is good until revoked.
        address =
          refreshTokens.get(refresh)?.address ??
          /^refresh-(.+)$/.exec(refresh)?.[1];
        if (address && !refreshTokens.has(refresh))
          refreshTokens.set(refresh, { address, client: clientId ?? "" });
        if (
          !address ||
          revokedTokens.has(refresh) ||
          endedAddresses.has(address)
        )
          return send(res, 400, {
            error: "invalid_grant",
            error_description: "Token has been expired or revoked.",
          });
      } else return send(res, 400, { error: "unsupported_grant_type" });
      const a = account(address);
      const access = `access-${address}-${++a.tokenCalls}`;
      accessTokens.set(access, address);
      accessClients.set(access, clientId ?? "");
      if (clientId === "e2e-internal-client") {
        if (grant === "authorization_code")
          consented.set(refresh, grantedScope.split(" "));
        accessScopes.set(
          access,
          grants.get(address) ??
            consented.get(refresh) ??
            (await askedByTheApp()),
        );
      }
      return send(res, 200, {
        access_token: access,
        expires_in: 3599,
        token_type: "Bearer",
        scope: grantedScope,
        ...(grant === "authorization_code"
          ? { refresh_token: refresh, id_token: idToken(address) }
          : {}),
      });
    }
    if (path === "/revoke" && method === "POST") {
      const token = new URLSearchParams(await readBody(req)).get("token") ?? "";
      const owner = accessTokens.get(token);
      const grant =
        refreshTokens.get(token) ??
        (owner
          ? { address: owner, client: accessClients.get(token) ?? "" }
          : undefined);
      if (!grant) return send(res, 400, { error: "invalid_token" });
      endGrants(grant);
      account(grant.address).revoked.push(token);
      return send(res, 200, {});
    }

    // ---- who signed in: the account's email, as Google's userinfo gives it
    if (path === "/v1/userinfo" || path === "/oauth2/v3/userinfo") {
      const address = bearerAddress(req);
      if (!address) return send(res, 401, { error: "unauthorized" });
      return send(res, 200, {
        sub: `sub-${address}`,
        email: address,
        email_verified: true,
        name: nameOf(address),
      });
    }

    // ---- Google's browser scripts (the file picker and its sign-in)
    if (path === "/js/api.js" || path === "/gsi/client") {
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
      return void res.end(PICKER_SCRIPTS);
    }

    // ---- Google's thumbnails and the viewer of a PDF kept somewhere else
    if (path === "/thumbnail" && method === "GET")
      return await sendThumbnail(res, url.searchParams.get("id") ?? "");
    const thumb = /^\/fake-thumbnail\/([^=/]+)/.exec(path);
    if (thumb && method === "GET")
      return await sendThumbnail(res, decodeURIComponent(thumb[1]!));
    if ((path === "/viewer" || path === "/gview") && method === "GET") {
      const target = url.searchParams.get("url") ?? "";
      if (!(await holdIfHeld(res, "viewer", target))) return;
      const name = decodeURIComponent(
        target.split("?")[0]!.split("/").pop() ?? "a file",
      );
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return void res.end(filePage(name));
    }

    // ---- Drive: what a signed-out visitor sees
    const stranger =
      STRANGER_PATH.exec(path)?.[1] ??
      (path === "/open" || path === "/uc"
        ? url.searchParams.get("id")
        : undefined);
    if (stranger !== undefined && method === "GET") {
      const file = driveFiles.get(stranger ?? "");
      if (!file || file.trashed) {
        res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
        return void res.end(
          "<!doctype html><title>Not Found</title><p>Sorry, the file you have requested does not exist.</p>",
        );
      }
      if (file.anyone) {
        if (
          path.endsWith("/preview") &&
          !(await holdIfHeld(res, "viewer", file.id))
        )
          return;
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return void res.end(filePage(file.name));
      }
      if (file.strangerSees === "request-access") {
        res.writeHead(403, { "content-type": "text/html; charset=utf-8" });
        return void res.end(
          "<!doctype html><title>Google Drive - Access Denied</title><h1>You need access</h1><p>Request access, or switch to an account with access.</p>",
        );
      }
      res.writeHead(302, {
        location: "https://accounts.google.com/v3/signin/identifier",
      });
      return void res.end();
    }

    // ---- Drive: resumable uploads
    if (path === SESSION_PATH || path.startsWith(`${SESSION_PATH}/`)) {
      const session = url.searchParams.get("upload_id");
      if (session !== null) {
        const upload = uploads.get(session);
        return upload
          ? await talkToSession(req, res, upload)
          : send(res, 404, { error: "no such upload" });
      }
      const target = decodeURIComponent(path.slice(SESSION_PATH.length + 1));
      if (method === "POST" && !target)
        return await startUpload(req, res, url, null);
      if (method === "PATCH" && target)
        return await startUpload(req, res, url, target);
      return send(res, 404, { error: "nothing here" });
    }

    // ---- Drive: the API
    const driveMatch = /^\/drive\/v3\/files\/([^/]+)(\/permissions)?$/.exec(
      path,
    );
    if (driveMatch) {
      if (refused(req, res, NEEDS.drive)) return;
      const file = driveFiles.get(decodeURIComponent(driveMatch[1]!));
      const signedIn = bearerAddress(req);
      const hqsOwn = accessTokens.has(
        (req.headers.authorization ?? "").replace(/^Bearer /, ""),
      );
      if (file && !canSee(file, url, hqsOwn)) return notFound(res);
      if (file && modeFor(file.name, file.id)?.mode === "unavailable")
        return unavailable(res);
      if (method !== "GET") {
        const id = decodeURIComponent(driveMatch[1]!);
        driveWrites.set(id, [...(driveWrites.get(id) ?? []), { method, path }]);
      }
      if (driveMatch[2]) {
        if (!signedIn) return send(res, 401, { error: "unauthorized" });
        if (!file || method !== "POST")
          return send(res, 404, {
            error: { code: 404, message: "File not found." },
          });
        if (modeFor(file.name, file.id)?.mode === "sharing-too-fast")
          return send(res, 403, SHARING_TOO_FAST);
        if (!file.shareable)
          return send(res, 403, {
            error: {
              code: 403,
              message:
                "The user does not have sufficient permissions for this file.",
            },
          });
        file.anyone = true;
        return send(res, 200, {
          id: "anyoneWithLink",
          type: "anyone",
          role: "reader",
        });
      }
      if (!signedIn && !url.searchParams.has("key"))
        return send(res, 401, { error: "unauthorized" });
      if (!file)
        return send(res, 404, {
          error: { code: 404, message: "File not found." },
        });
      if (method === "PATCH" || method === "DELETE") {
        if (!signedIn) return send(res, 401, { error: "unauthorized" });
        if (method === "DELETE") {
          if (file.driveId)
            return send(res, 403, {
              error: {
                code: 403,
                message:
                  "The user does not have sufficient permissions for this file.",
                errors: [{ reason: "insufficientFilePermissions" }],
              },
            });
          driveFiles.delete(file.id);
          res.writeHead(204);
          return void res.end();
        }
        const change = JSON.parse(await readBody(req)) as {
          trashed?: boolean;
          name?: string;
          appProperties?: Record<string, string | null>;
        };
        markFile(file, change.appProperties);
        if (change.trashed !== undefined) file.trashed = change.trashed;
        if (change.name !== undefined) file.name = change.name;
      }
      return send(res, 200, {
        id: file.id,
        name: file.name,
        mimeType: file.mimeType,
        ...(file.resourceKey ? { resourceKey: file.resourceKey } : {}),
        ...(file.driveId
          ? { driveId: file.driveId }
          : { owners: [{ emailAddress: file.owner }] }),
        ...(file.parents ? { parents: file.parents } : {}),
        ...(file.size === undefined ? {} : { size: String(file.size) }),
        createdTime: file.createdTime,
        modifiedTime: file.modifiedTime,
        trashed: file.trashed,
        ...(file.appProperties &&
        /\bappProperties\b|\*/.test(url.searchParams.get("fields") ?? "")
          ? { appProperties: file.appProperties }
          : {}),
        webViewLink: `https://drive.google.com/file/d/${file.id}/view`,
        ...(file.thumbnail === "none"
          ? {}
          : {
              thumbnailLink: `http://${req.headers.host}/fake-thumbnail/${file.id}=s220`,
            }),
      });
    }

    // ---- calendar reads
    if (path.startsWith("/calendar/v3/")) {
      const address = bearerAddress(req);
      if (!address) return send(res, 401, { error: "unauthorized" });
      const needs =
        path === "/calendar/v3/users/me/calendarList"
          ? NEEDS.calendarList
          : method === "GET"
            ? NEEDS.eventsRead
            : NEEDS.eventsWrite;
      if (refused(req, res, needs)) return;
      const a = account(address);
      const calendars = a.calendars ?? [
        { id: address, name: "Personal", events: [] },
      ];
      // Google takes "primary" for the account's main calendar.
      const calendarId = (inPath: string) =>
        inPath === "primary" ? calendars[0]?.id : decodeURIComponent(inPath);
      const isEvents = /\/events$/.test(path);
      if (isEvents) a.reads++;
      if (a.mode === "500")
        return send(res, 500, {
          error: { code: 500, message: "Backend Error" },
        });
      if (a.mode === "hang") return; // never answers; the caller's timeout ends it
      if (path === "/calendar/v3/users/me/calendarList")
        return send(res, 200, {
          items: calendars.map((c, i) => ({
            id: c.id,
            summary: c.name,
            ...(i === 0 ? { primary: true } : {}),
          })),
        });
      const m = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(path);
      const one = /^\/calendar\/v3\/calendars\/([^/]+)\/events\/([^/]+)$/.exec(
        path,
      );
      if (one) {
        a.calendars ??= calendars;
        const calendar = a.calendars.find((c) => c.id === calendarId(one[1]));
        if (!calendar) return send(res, 404, { error: "not found" });
        const at = calendar.events.findIndex(
          (e) => e.id === decodeURIComponent(one[2]),
        );
        if (at < 0) return send(res, 404, { error: "event not found" });
        if (method === "DELETE") {
          calendar.events.splice(at, 1);
          res.writeHead(204);
          return res.end();
        }
        if (method === "PUT" || method === "PATCH") {
          const sent = JSON.parse(await readBody(req));
          const w = (v: { date?: string; dateTime?: string } | undefined) =>
            v ? (v.dateTime ?? v.date ?? "") : undefined;
          const was = calendar.events[at]!;
          calendar.events[at] = {
            ...was,
            title: sent.summary ?? was.title,
            description: sent.description ?? was.description,
            start: w(sent.start) ?? was.start,
            end: w(sent.end) ?? was.end,
          };
          return send(res, 200, { id: was.id });
        }
      }
      if (m && method === "POST") {
        a.calendars ??= calendars;
        const calendar = a.calendars.find((c) => c.id === calendarId(m[1]));
        if (!calendar) return send(res, 404, { error: "not found" });
        const sent = JSON.parse(await readBody(req));
        if (calendar.events.some((e) => e.id === sent.id))
          return send(res, 409, { error: "duplicate" });
        const at = (w: { date?: string; dateTime?: string }) =>
          w.dateTime ?? w.date ?? "";
        calendar.events.push({
          id: sent.id,
          title: sent.summary ?? "",
          description: sent.description,
          iCalUID: sent.iCalUID ?? `${sent.id}@google.com`,
          start: at(sent.start ?? {}),
          end: at(sent.end ?? {}),
        });
        return send(res, 200, { id: sent.id });
      }
      if (m) {
        const calendar = calendars.find((c) => c.id === calendarId(m[1]));
        if (!calendar) return send(res, 404, { error: "not found" });
        const min =
          Date.parse(url.searchParams.get("timeMin") ?? "") || -Infinity;
        const max =
          Date.parse(url.searchParams.get("timeMax") ?? "") || Infinity;
        const field = (v: string) =>
          v.length === 10 ? { date: v } : { dateTime: v };
        return send(res, 200, {
          summary: calendar.name,
          timeZone: "America/Los_Angeles",
          nextSyncToken: `sync-${calendar.id}`,
          items: (url.searchParams.has("syncToken") ? [] : calendar.events)
            .filter((e) => Date.parse(e.start) < max && Date.parse(e.end) > min)
            .map((e, i) => ({
              id: e.id ?? `${calendar.id}-${i}`,
              status: "confirmed",
              summary: e.title,
              location: e.location,
              htmlLink: `https://www.google.com/calendar/event?eid=${i}`,
              description: e.description,
              iCalUID: e.iCalUID,
              start: field(e.start),
              end: field(e.end),
            })),
        });
      }
    }
    send(res, 404, { error: "nothing here" });
  } catch (error) {
    console.error(error);
    send(res, 500, { error: "fake google failed" });
  }
});
// PORT=0 takes a free port, and the line says which.
server.listen(Number(process.env.PORT ?? 3103), () =>
  console.log(`Fake Google on ${(server.address() as AddressInfo).port}`),
);

// An unsigned id token carrying the account's email, for code that reads it.
function idToken(address: string): string {
  const part = (o: object) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part({
    iss: "https://accounts.google.com",
    sub: `sub-${address}`,
    email: address,
    email_verified: true,
    name: nameOf(address),
  })}.`;
}

const nameOf = (address: string) => address.split("@")[0];

const SCOPE_NAMES_KEYS = Object.keys(SCOPE_NAMES);
