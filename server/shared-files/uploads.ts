import { eq } from "drizzle-orm";
import { z } from "zod";
import { getChapterSettings } from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import { chapterSettings, sharedFiles } from "../db/schema.ts";
import {
  googleAnswer,
  GoogleBadResponse,
  GoogleConnectionBroken,
  GoogleDailyLimit,
  GoogleNeedsPermission,
  googleRequest,
  GoogleRequestFailed,
  GoogleStopped,
  GoogleTimeout,
  GoogleUnavailable,
} from "../google/client.ts";
import { getGoogleConnection } from "../google/tokens.ts";
import { googleUrl, mocksPlayGoogle } from "../google/urls.ts";
import { appUrl } from "../jobs/qstash.ts";
import { forBrowser, outsideAddress } from "../mocks/browser.ts";
import { outsideFetch } from "../mocks/outside.ts";
import { allIn } from "../in-turn.ts";

// Uploading to the chapter's Google Drive as HQ's own files account. HQ's
// server starts a resumable upload with Google and hands its address to the
// browser, which sends the file straight to Google, so big files never pass
// through HQ. The account's permission covers only the files HQ made and the
// folder the system admin picked for it.

const DRIVE = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER_TYPE = "application/vnd.google-apps.folder";
// The page stops waiting after 15 seconds, and adding a file asks Google
// several things in a row, so each gets a short time.
const TIMEOUT_MS = 4_000;
// HQ's own mark on each file it uploads, which only HQ can read. Cancelling an
// upload trashes a file only while it says "started", so a file that was ever
// in the list is safe, even once it's removed from it.
const mark = (state: "started" | "added") => ({
  appProperties: { hqUpload: state },
});
// Someone is waiting on the page, so Google is asked once, and even while it's
// known to refuse the account (`evenIfStopped`): it may have been put right, and
// a file that's on its way has to be added or taken back.
const ONCE = { retries: 0, timeoutMs: TIMEOUT_MS };

/** Why an upload can't go on. */
export type UploadProblem =
  /** The files account isn't set, or no folder was ever chosen. */
  | "not-set-up"
  /** No Google account works until the system admin fixes a setting. */
  | "not-working"
  /** Google didn't answer. */
  | "google-unavailable"
  /** The files account needs new access. */
  | "reconnect"
  /** The chosen folder can't be used anymore. */
  | "folder-gone"
  /** The files account's Google storage is full. */
  | "drive-full"
  /** The shared drive has as many files as Google allows. */
  | "shared-drive-full"
  /** Too much uploading or sharing at once: it works again in a while. */
  | "too-fast"
  /** The chapter's Google Workspace doesn't let HQ use Drive. */
  | "not-allowed"
  /** It doesn't let HQ open the file to anyone with the link. */
  | "cant-share"
  /** Google won't let HQ change the file a new version is for. */
  | "cant-change";

/** The chapter setting that keeps the chosen folder's name, as Drive had it. */
export const FOLDER_NAME = "sharedFileUploadFolderName";

export type UploadSetup =
  | {
      state: "ready";
      folderId: string;
      folderName: string | null;
      address: string;
    }
  | { state: "no-folder"; address: string }
  /** The files account isn't set, or (`ended`) Google ended its access. */
  | { state: "not-connected"; ended: boolean };

/** Whether shared files can be uploaded, and if not, what's missing. */
export async function uploadSetup(db: Database): Promise<UploadSetup> {
  const [settings, connection] = await allIn(db, [
    async () => getChapterSettings(db),
    async () => getGoogleConnection(db, "files"),
  ]);
  if (connection?.status !== "connected") {
    return { state: "not-connected", ended: connection !== null };
  }
  const address = connection.email;
  const folderId = settings.sharedFileUploadFolderId;
  if (!folderId) return { state: "no-folder", address };
  const [named] = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, FOLDER_NAME));
  return {
    state: "ready",
    folderId,
    folderName: named?.value ?? null,
    address,
  };
}

/** What an officer is told when uploads aren't ready. */
export function notReady(setup: UploadSetup): UploadProblem {
  return setup.state === "not-connected" && setup.ended
    ? "reconnect"
    : "not-set-up";
}

// Google's 403 has many meanings, told apart by its reason
// (developers.google.com/workspace/drive/api/guides/handle-errors).
const REFUSED: Record<string, UploadProblem> = {
  storageQuotaExceeded: "drive-full",
  teamDriveFileLimitExceeded: "shared-drive-full",
  sharingRateLimitExceeded: "too-fast",
  domainPolicy: "not-allowed",
  // The Drive API is off in HQ's own Google project.
  accessNotConfigured: "not-working",
};

// For any other reason it's a setting of HQ's own that's wrong.
const UPLOAD_STOPPED = {
  "not-allowed": "not-allowed",
  "sign-in": "reconnect",
} as const;

/**
 * Runs calls to Google and names what went wrong. "refused" is a 403 whose
 * reason doesn't say more than that the files account may not do this here,
 * and "not-found" a file or folder it can't see.
 */
async function asking<T>(
  work: () => Promise<T>,
): Promise<{ ok: T } | { failed: UploadProblem | "not-found" | "refused" }> {
  try {
    return { ok: await work() };
  } catch (error) {
    if (error instanceof GoogleStopped) {
      return {
        failed:
          error.reason === "not-allowed" || error.reason === "sign-in"
            ? UPLOAD_STOPPED[error.reason]
            : "not-working",
      };
    }
    if (
      error instanceof GoogleConnectionBroken ||
      error instanceof GoogleNeedsPermission
    ) {
      return { failed: "reconnect" };
    }
    if (error instanceof GoogleRequestFailed) {
      if (error.status === 404) return { failed: "not-found" };
      if (error.status === 401) return { failed: "reconnect" };
      if (error.status === 403) {
        return { failed: REFUSED[error.reason ?? ""] ?? "refused" };
      }
      return { failed: "google-unavailable" };
    }
    // Below 500, what Google kept answering is that HQ is too fast.
    if (error instanceof GoogleUnavailable && error.status < 500) {
      return { failed: "too-fast" };
    }
    if (
      error instanceof GoogleUnavailable ||
      error instanceof GoogleTimeout ||
      error instanceof GoogleDailyLimit ||
      error instanceof GoogleBadResponse ||
      // What fetch throws when the connection fails.
      error instanceof TypeError
    ) {
      return { failed: "google-unavailable" };
    }
    throw error;
  }
}

const fileUrl = (
  base: string,
  id: string,
  query: Record<string, string>,
  below = "",
) => {
  const url = new URL(googleUrl(`${base}/${encodeURIComponent(id)}${below}`));
  url.search = new URLSearchParams({
    ...query,
    supportsAllDrives: "true",
  }).toString();
  return url.toString();
};

/**
 * Starts an upload: a new file in the upload folder, or with `fileId`, new
 * content for that Drive file. Answers the address the browser sends it to.
 */
export async function startUpload(
  db: Database,
  file: { size: number; contentType: string } & (
    { name: string; folderId: string } | { fileId: string }
  ),
): Promise<{ sessionUrl: string } | UploadProblem | "not-found"> {
  const version = "fileId" in file;
  const url = new URL(
    version
      ? fileUrl(UPLOAD, file.fileId, {})
      : googleUrl(`${UPLOAD}?supportsAllDrives=true`),
  );
  url.searchParams.set("uploadType", "resumable");
  const asked = await asking(async () => {
    const { headers } = await googleAnswer(
      {
        db,
        account: "files",
        url: url.toString(),
        method: version ? "PATCH" : "POST",
        headers: {
          // Google lets only pages at this address send to the session.
          Origin: new URL(appUrl("/")).origin,
          "X-Upload-Content-Type": file.contentType,
          "X-Upload-Content-Length": String(file.size),
        },
        body: version
          ? {}
          : {
              name: file.name,
              parents: [file.folderId],
              mimeType: file.contentType,
              ...mark("started"),
            },
        evenIfStopped: true,
      },
      ONCE,
    );
    return headers.get("location");
  });
  if ("ok" in asked) {
    if (!asked.ok) return "google-unavailable";
    return { sessionUrl: mocksPlayGoogle() ? forBrowser(asked.ok) : asked.ok };
  }
  // For a new file it's the folder HQ can't see or add to.
  if (asked.failed === "not-found")
    return version ? "not-found" : "folder-gone";
  if (asked.failed === "refused")
    return version ? "cant-change" : "folder-gone";
  return asked.failed;
}

const DriveUpload = z.object({
  id: z.string(),
  name: z.string(),
  mimeType: z.string(),
  resourceKey: z.string().optional(),
  parents: z.array(z.string()).optional(),
  trashed: z.boolean().optional(),
  createdTime: z.coerce.date(),
  modifiedTime: z.coerce.date(),
  // Google writes sizes as text.
  size: z.coerce.number().optional(),
  appProperties: z.record(z.string(), z.string()).optional(),
});
export type DriveUpload = z.output<typeof DriveUpload>;

const readFile = (db: Database, id: string) =>
  asking(() =>
    googleRequest(
      {
        db,
        account: "files",
        url: fileUrl(DRIVE, id, {
          fields:
            "id,name,mimeType,resourceKey,parents,trashed,createdTime,modifiedTime,size,appProperties",
        }),
        schema: DriveUpload,
        evenIfStopped: true,
      },
      ONCE,
    ),
  );

/**
 * A file HQ uploaded: to this folder, or with null, wherever it is in Drive
 * now, for a new version of it. "not-found" for anything else.
 */
export async function readUpload(
  db: Database,
  id: string,
  folderId: string | null,
): Promise<DriveUpload | UploadProblem | "not-found"> {
  const read = await readFile(db, id);
  if (!("ok" in read)) {
    if (read.failed !== "refused") return read.failed;
    return folderId === null ? "cant-change" : "not-found";
  }
  const file = read.ok;
  return file.trashed ||
    file.mimeType === FOLDER_TYPE ||
    (folderId !== null && !file.parents?.includes(folderId))
    ? "not-found"
    : file;
}

/**
 * The folder's name when HQ's files account can use it as the upload folder,
 * false when it can't, or what went wrong asking Google.
 */
export async function usableFolder(
  db: Database,
  id: string,
): Promise<{ name: string } | false | UploadProblem> {
  const read = await readFile(db, id);
  if ("ok" in read) {
    const { trashed, mimeType, name } = read.ok;
    return !trashed && mimeType === FOLDER_TYPE ? { name } : false;
  }
  return read.failed === "refused" || read.failed === "not-found"
    ? false
    : read.failed;
}

/** Sets an uploaded file to "Anyone with the link can view", then marks it as added. */
export async function shareUpload(
  db: Database,
  id: string,
): Promise<"shared" | UploadProblem> {
  const shared = await asking(async () => {
    await googleAnswer(
      {
        db,
        account: "files",
        url: fileUrl(DRIVE, id, {}, "/permissions"),
        method: "POST",
        body: { type: "anyone", role: "reader" },
        evenIfStopped: true,
      },
      ONCE,
    );
    // Only once it's shared: a file Google won't share is still an upload to
    // give up. Out of the trash too, in case Cancel was pressed meanwhile.
    await googleAnswer(
      {
        db,
        account: "files",
        url: fileUrl(DRIVE, id, {}),
        method: "PATCH",
        body: { ...mark("added"), trashed: false },
        evenIfStopped: true,
      },
      ONCE,
    );
  });
  if ("ok" in shared) return "shared";
  // The chapter's Google Workspace doesn't let this account share files.
  if (shared.failed === "refused") return "cant-share";
  return shared.failed === "not-found" ? "google-unavailable" : shared.failed;
}

/**
 * The address of an upload Google started, or null for any other: it comes
 * back from the browser, and HQ must not be sent anywhere else by it.
 */
export function uploadSession(address: string): URL | null {
  const url = URL.parse(
    mocksPlayGoogle() ? (outsideAddress(address) ?? "") : address,
  );
  const google = new URL(googleUrl(UPLOAD));
  return url &&
    url.origin === google.origin &&
    !url.username &&
    !url.password &&
    /^\/upload\/drive\/v3\/files(\/[\w-]+)?$/.test(url.pathname) &&
    url.searchParams.get("upload_id")
    ? url
    : null;
}

const Finished = z.object({ id: z.string() });

/**
 * Ends an upload. When the file already got there, answers its id in Drive,
 * from Google and never from the browser; otherwise nothing of it is kept.
 */
async function endSession(session: URL): Promise<string | null> {
  const send = (method: string, headers: Record<string, string> = {}) =>
    outsideFetch(session, {
      method,
      headers,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  const finished = async () => {
    // Asks how far it got, sending nothing.
    const asked = await send("PUT", { "Content-Range": "bytes */*" });
    // Google's own trouble doesn't say whether the file is there.
    if (asked.status >= 500) return "unknown";
    return asked.ok ? Finished.parse(await asked.json()) : null;
  };
  const before = await finished();
  if (before && before !== "unknown") return before.id;
  await send("DELETE");
  // The last of it can arrive just before the upload is given up, and trouble
  // on Google's side is often over by the second question.
  const after = await finished();
  if (after === "unknown") throw new Error("Google didn't answer.");
  return after?.id ?? null;
}

/**
 * Gives an upload up: ends it and, when the whole file already reached Drive,
 * moves it to the trash (the files account may not delete for good). A file
 * that is or was in Shared files is left alone; when it's there now, its id is
 * the answer, because the upload may have been a new version of it.
 */
export async function giveUpUpload(
  db: Database,
  session: URL,
): Promise<"cancelled" | "google-unavailable" | { listed: string }> {
  let id: string | null;
  try {
    id = await endSession(session);
  } catch {
    return "google-unavailable";
  }
  if (!id) return "cancelled";
  const [listed] = await db
    .select({ id: sharedFiles.id })
    .from(sharedFiles)
    .where(eq(sharedFiles.driveFileId, id));
  if (listed) return { listed: listed.id };
  const setup = await uploadSetup(db);
  if (setup.state !== "ready") return "cancelled";
  const file = await readUpload(db, id, setup.folderId);
  if (typeof file === "string") return leftFor(file);
  if (file.appProperties?.hqUpload !== "started") return "cancelled";
  const trashed = await asking(() =>
    googleAnswer(
      {
        db,
        account: "files",
        url: fileUrl(DRIVE, file.id, {}),
        method: "PATCH",
        body: { trashed: true },
        evenIfStopped: true,
      },
      ONCE,
    ),
  );
  return "failed" in trashed ? leftFor(trashed.failed) : "cancelled";
}

/** A file Google would let HQ trash another time isn't given up yet. */
const leftFor = (problem: string) =>
  problem === "google-unavailable" || problem === "too-fast"
    ? "google-unavailable"
    : "cancelled";
