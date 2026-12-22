import { getChapterSettings } from "../chapter-settings.ts";
import type { Database } from "../db/index.ts";
import { driveFileId, readDriveFile } from "../shared-files/drive.ts";
import {
  kindOfMimeType,
  kindOfPath,
  type FileKind,
} from "../shared-files/kinds.ts";
import { readLinkPreview, type LinkPreview } from "./preview.ts";
import { readUrl, readableUrl } from "./reader.ts";

// Whether a link to a file opens for anyone, without signing in: what the
// Add file dialogs check before a file can be added by link, what linking
// minutes checks, and what the daily check asks again of every shared file,
// event file and minutes Doc. Links are opened through the safe reader,
// reading only the status and headers, so a file is never downloaded.

export type LinkOpens = "public" | "sign-in" | "not-found" | "unreachable";

const SIGN_IN_HOSTS = new Set([
  "accounts.google.com",
  "login.microsoftonline.com",
  "login.microsoft.com",
  "login.live.com",
  "account.live.com",
  "appleid.apple.com",
  "signin.aws.amazon.com",
]);
const SIGN_IN_PATH =
  /(^|\/)(login|log-in|log_in|signin|sign-in|sign_in|servicelogin|sso)(\/|\.|$)/i;

/** Whether an address is a sign-in page, by its host or its path. */
export function isSignInPage(url: URL): boolean {
  return (
    SIGN_IN_HOSTS.has(url.hostname.toLowerCase()) ||
    SIGN_IN_PATH.test(url.pathname)
  );
}

/** What opening a link as a stranger found, and the kind of content it gave. */
export type LinkReach = {
  opens: LinkOpens;
  contentType: string;
  /** The safe reader wouldn't read it: a private address, or too many redirects. */
  refused: boolean;
};

/** Whether the link opens for anyone, and its content type. Never throws. */
export async function readLinkOpens(
  url: string,
  env: Record<string, string | undefined> = process.env,
): Promise<LinkReach> {
  const read = await readUrl(url, {
    want: "headers",
    env,
    onRedirect: (location) => (isSignInPage(location) ? "stop" : "follow"),
  });
  if (!read.ok) {
    return {
      opens: "unreachable",
      contentType: "",
      refused: read.reason === "refused",
    };
  }
  const { status, contentType } = read;
  const opens = ((): LinkOpens => {
    if (status >= 300 && status < 400) {
      return isSignInPage(new URL(read.url)) ? "sign-in" : "unreachable";
    }
    if (status === 401 || status === 403) return "sign-in";
    if (status === 404 || status === 410) return "not-found";
    if (status >= 200 && status < 300) {
      return isSignInPage(new URL(read.url)) ? "sign-in" : "public";
    }
    return "unreachable";
  })();
  return { opens, contentType, refused: false };
}

/** Whether the link opens for anyone. Never throws. */
export async function checkLinkOpens(
  url: string,
  env: Record<string, string | undefined> = process.env,
): Promise<LinkOpens> {
  return (await readLinkOpens(url, env)).opens;
}

/** A linked file as the check read it. */
export type LinkedFile = {
  /** The address as given, without its #fragment. */
  url: string;
  /** The address's host, without "www.". */
  site: string;
  /** A Drive file's name, else the page's title, else the file name in the path, else the site. */
  title: string;
  kind: FileKind;
  /** A Drive file's type as Google gives it; null when Google gave no details, and outside Drive. */
  mimeType: string | null;
  driveFileId: string | null;
  resourceKey: string | null;
  createdAt: Date | null;
  modifiedAt: Date | null;
  /** A Drive file's owner's address, when Google gives it. */
  owner: string | null;
  /**
   * A Drive file owned by an address on the chapter's Workspace domain, or
   * one in a shared drive; false for a link outside Drive. With only an API
   * key, Google doesn't say which organization a shared drive belongs to.
   */
  inChapterDrive: boolean;
};

export type LinkedFileCheck =
  | { opens: "yes"; file: LinkedFile; preview: LinkPreview | null }
  | {
      opens: "no";
      why: "not-a-link" | "sign-in" | "not-found" | "refused";
      /** A Drive file Google described, though anyone can't open it. */
      file: LinkedFile | null;
    }
  /** Google or the site didn't answer: nothing is known, so nothing should be marked. */
  | { opens: "unknown" };

export type LinkedFileOptions = {
  /** The Drive file's resource key, when one is kept; else the link's own. */
  resourceKey?: string | null;
  /**
   * Google's short-lived permission from the file picker, for a file the
   * member picked: Drive is asked as them instead of with the API key. Used
   * for this check only, never kept.
   */
  accessToken?: string | undefined;
  /** Also read the page's share preview of a link that opens. */
  preview?: boolean;
};

/** The title a file's path gives, such as "Pledge handbook" from /Pledge%20handbook.pdf. */
function titleFromPath(url: URL): string | null {
  const last = url.pathname.split("/").filter(Boolean).at(-1);
  if (!last) return null;
  try {
    return (
      decodeURIComponent(last)
        .replace(/\.[a-z0-9]{2,5}$/i, "")
        .trim() || null
    );
  } catch {
    return null;
  }
}

/** The kind a Docs address says it is, for a file Google gave no details of. */
function kindFromDrivePath(url: URL): FileKind | null {
  if (url.pathname.startsWith("/document/")) return "doc";
  if (url.pathname.startsWith("/spreadsheets/")) return "sheet";
  if (url.pathname.startsWith("/presentation/")) return "slides";
  return null;
}

/** The check's answer for a link that doesn't open, or null when it does. */
function notOpening(
  reach: LinkReach,
  file: LinkedFile | null,
): LinkedFileCheck | null {
  switch (reach.opens) {
    case "public":
      return null;
    case "sign-in":
    case "not-found":
      return { opens: "no", why: reach.opens, file };
    case "unreachable":
      return reach.refused
        ? { opens: "no", why: "refused", file }
        : { opens: "unknown" };
  }
}

/**
 * Whether a shared file, an event file or a minutes Doc opens for anyone,
 * and what HQ reads about it. A Drive or Docs link is opened as a stranger
 * and also asked of the Drive API, with the API key and the file's resource
 * key (or the picker's permission), for its name, kind, dates and owner.
 * Any other link is opened through the safe reader. Never throws, and counts
 * no read against a member's limit: callers do.
 */
export async function checkLinkedFile(
  db: Database,
  raw: string,
  options: LinkedFileOptions = {},
): Promise<LinkedFileCheck> {
  const url = readableUrl(raw.trim());
  if (!url) return { opens: "no", why: "not-a-link", file: null };
  const site = url.hostname.toLowerCase().replace(/^www\./, "");
  const driveId = driveFileId(url);

  if (!driveId) {
    const reach = await readLinkOpens(url.href);
    const notOpen = notOpening(reach, null);
    if (notOpen) return notOpen;
    const preview = await readLinkPreview(url.href);
    return {
      opens: "yes",
      preview,
      file: {
        url: url.href,
        site,
        title: preview?.title ?? titleFromPath(url) ?? site,
        kind:
          kindOfMimeType(reach.contentType) ??
          kindOfPath(url.pathname) ??
          "page",
        mimeType: null,
        driveFileId: null,
        resourceKey: null,
        createdAt: null,
        modifiedAt: null,
        owner: null,
        inChapterDrive: false,
      },
    };
  }

  const token = options.accessToken;
  const resourceKey =
    options.resourceKey ?? url.searchParams.get("resourcekey");
  const access = token
    ? { token }
    : process.env.GOOGLE_API_KEY
      ? { key: process.env.GOOGLE_API_KEY }
      : null;
  const [reach, found] = await Promise.all([
    readLinkOpens(url.href),
    access ? readDriveFile(driveId, access, resourceKey) : null,
  ]);
  // A picked file is one the member can reach, so Google not finding it
  // means it's gone. The API key sees only files anyone can open, so for it
  // "not found" can also be a private file: opening the link decides which.
  // A file in the trash may still open for a while, but it's on its way out.
  if (found === "trashed" || (token && found === "not-found")) {
    return { opens: "no", why: "not-found", file: null };
  }
  const details = typeof found === "object" ? found : null;
  // Google not answering for a file someone just picked with it is Google
  // not answering.
  if (token && !details) return { opens: "unknown" };

  const domain = (await getChapterSettings(db)).workspaceDomain?.toLowerCase();
  const owner = details?.owner?.toLowerCase() ?? null;
  const file = (title: string): LinkedFile => ({
    url: url.href,
    site,
    title,
    kind:
      (details && kindOfMimeType(details.mimeType)) ??
      kindFromDrivePath(url) ??
      "file",
    mimeType: details?.mimeType ?? null,
    driveFileId: driveId,
    resourceKey: details?.resourceKey ?? resourceKey,
    createdAt: details?.createdAt ?? null,
    modifiedAt: details?.modifiedAt ?? null,
    owner,
    inChapterDrive:
      Boolean(details?.sharedDriveId) ||
      Boolean(domain && owner?.split("@").at(-1) === domain),
  });

  const notOpen = notOpening(reach, details ? file(details.name) : null);
  if (notOpen) return notOpen;
  const read =
    options.preview || !details ? await readLinkPreview(url.href) : null;
  // The file's own name, not the title Drive's page gives it, even when the
  // page can't be read.
  const preview =
    details && options.preview
      ? {
          url: url.href,
          kind: "page" as const,
          site,
          description: null,
          imageUrl: null,
          iconUrl: null,
          imageWidth: null,
          imageHeight: null,
          video: false,
          ...read,
          title: details.name,
        }
      : read;
  return {
    opens: "yes",
    preview,
    file: file(details?.name ?? read?.title ?? "Drive file"),
  };
}

export type LinkRecheck =
  | {
      opens: "yes";
      /** When a Drive file last changed; null for any other link. */
      modifiedAt: Date | null;
    }
  | { opens: "no" }
  /** Nothing is known, so nothing should change. */
  | {
      opens: "unknown";
      why:
        | "no-api-key"
        | "no-answer"
        /** The API says there's no such file, yet its page opens for anyone. */
        | "answers-disagree";
    };

/**
 * Whether a file HQ already keeps still opens for anyone, for the daily
 * check. Google's API answers for a Drive file, asked with the API key and
 * the file's resource key; any other link is opened as a stranger. Never
 * throws.
 */
export async function recheckLinkedFile(file: {
  url: string;
  driveFileId: string | null;
  resourceKey: string | null;
}): Promise<LinkRecheck> {
  const page = () => checkLinkOpens(file.url);
  if (!file.driveFileId) {
    const opens = await page();
    if (opens === "public") return { opens: "yes", modifiedAt: null };
    return opens === "unreachable"
      ? { opens: "unknown", why: "no-answer" }
      : { opens: "no" };
  }
  const key = process.env.GOOGLE_API_KEY;
  if (!key) return { opens: "unknown", why: "no-api-key" };
  const found = await readDriveFile(
    file.driveFileId,
    { key },
    file.resourceKey,
  );
  switch (found) {
    case "trashed":
      return { opens: "no" };
    case "unavailable":
      return { opens: "unknown", why: "no-answer" };
    case "not-found": {
      // A key that can't see the file gets the same answer as a file that's
      // gone, and would mark every file. The file's own page tells them apart.
      const opens = await page();
      if (opens === "public") {
        return { opens: "unknown", why: "answers-disagree" };
      }
      return opens === "unreachable"
        ? { opens: "unknown", why: "no-answer" }
        : { opens: "no" };
    }
    default:
      return { opens: "yes", modifiedAt: found.modifiedAt };
  }
}

/** Why a link doesn't open, as the Add file dialogs say it: what HQ couldn't read is "unreachable". */
export function whyNotOpening(
  checked: Exclude<LinkedFileCheck, { opens: "yes" }>,
): Exclude<LinkOpens, "public"> | "not-a-link" {
  if (checked.opens === "unknown" || checked.why === "refused") {
    return "unreachable";
  }
  return checked.why;
}
