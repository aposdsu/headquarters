import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import {
  members,
  positionHolders,
  positions,
  sharedFiles,
} from "../db/schema.ts";
import { Forbidden } from "../actions/define.ts";
import { readLinkOpens, type LinkOpens } from "../links/check.ts";
import { readLinkPreview } from "../links/preview.ts";
import { takeRead } from "../links/previews.ts";
import { readableUrl } from "../links/reader.ts";
import { memberName } from "../members/name.ts";
import { termForToday } from "../terms.ts";
import {
  driveFileId,
  readDriveFile,
  readSignedInAddress,
  type DriveAccess,
  type DriveFile,
} from "./drive.ts";
import { kindOfMimeType, kindOfPath, type FileKind } from "./kinds.ts";

// What the Add file dialog finds out about a link before "Add file" turns on:
// it opens the link as a stranger would, signed in to nothing, and for a
// Drive file reads its details. The same check runs again when the file is
// added, so nothing the browser says is taken on trust.

/** A file as the check found it, and as it's saved. */
export type CheckedFile = {
  /** Where it opens: the address as given, without its #fragment. */
  url: string;
  /** What makes it the same file as another link to it. */
  key: string;
  title: string;
  kind: FileKind;
  site: string;
  driveFileId: string | null;
  resourceKey: string | null;
  createdAt: string | null;
  modifiedAt: string | null;
};

export type LinkCheck =
  | {
      status: "passed";
      file: CheckedFile;
      /** A Drive file owned outside the chapter's Google Workspace. */
      outsideDrive: boolean;
      /** HQ just turned on link sharing for it. */
      turnedOn?: true;
    }
  /** A Drive file the member picked that only some people can open: HQ can turn on link sharing. */
  | { status: "not-shared"; file: CheckedFile }
  | { status: "sign-in" | "not-found" | "unreachable" | "not-a-link" }
  | {
      status: "already-added";
      /** The file in the list, for "Show it". */
      id: string;
      /** Shown as "Added by Priya Raman on Mar 12." */
      addedBy: string;
      addedOn: string;
    }
  /** The picker was signed in to an account that isn't a position account the member holds. */
  | { status: "wrong-account"; accounts: string[] };

export type CheckInput = { url: string; accessToken?: string | undefined };

/** The chapter accounts of the positions the member holds this term. */
export async function positionAccountsOf(
  db: Database,
  memberId: string,
): Promise<{ position: string; account: string }[]> {
  const term = await termForToday(db);
  if (!term) return [];
  const rows = await db
    .select({ position: positions.name, account: positions.accountEmail })
    .from(positionHolders)
    .innerJoin(positions, eq(positions.id, positionHolders.positionId))
    .where(
      and(
        eq(positionHolders.memberId, memberId),
        eq(positionHolders.termId, term.id),
        isNull(positions.deletedAt),
        isNotNull(positions.accountEmail),
      ),
    )
    .orderBy(positions.name);
  return rows.flatMap((r) =>
    r.account ? [{ position: r.position, account: r.account }] : [],
  );
}

const hostOf = (url: URL) => url.hostname.toLowerCase().replace(/^www\./, "");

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

const failure: Record<LinkOpens, LinkCheck | null> = {
  public: null,
  "sign-in": { status: "sign-in" },
  "not-found": { status: "not-found" },
  unreachable: { status: "unreachable" },
};

/**
 * Checks a link for a member who may add files. `accessToken` is Google's
 * short-lived permission from the file picker, sent only for a file the member
 * chose with it; it's used for these reads and never kept. Throws `Forbidden`
 * when a token comes from a member who holds no position account.
 */
export async function checkLink(
  db: Database,
  memberId: string,
  input: CheckInput,
  options: { countRead?: boolean } = {},
): Promise<LinkCheck> {
  const url = readableUrl(input.url.trim());
  if (!url) return { status: "not-a-link" };

  const token = input.accessToken;
  if (token) {
    const accounts = await positionAccountsOf(db, memberId);
    if (accounts.length === 0) throw new Forbidden();
    const address = await readSignedInAddress(token);
    if (!address) return { status: "unreachable" };
    if (!accounts.some((a) => a.account.toLowerCase() === address)) {
      return {
        status: "wrong-account",
        accounts: [...new Set(accounts.map((a) => a.account))],
      };
    }
  }

  const driveId = driveFileId(url);
  const key = driveId ? `drive:${driveId}` : url.href;
  const settings = await getChapterSettings(db);
  const [existing] = await db
    .select({
      id: sharedFiles.id,
      member: {
        firstName: members.firstName,
        preferredFirstName: members.preferredFirstName,
        lastName: members.lastName,
      },
      addedAt: sharedFiles.addedAt,
    })
    .from(sharedFiles)
    .innerJoin(members, eq(members.id, sharedFiles.addedByMemberId))
    .where(eq(sharedFiles.key, key));
  if (existing) {
    return {
      status: "already-added",
      id: existing.id,
      addedBy: memberName(existing.member),
      addedOn: formatChapterTime(existing.addedAt, settings.timeZone, "MMM d"),
    };
  }

  if (options.countRead !== false && !(await takeRead(db, memberId))) {
    return { status: "unreachable" };
  }

  const reach = await readLinkOpens(url.href);
  const base = { url: url.href, key, site: hostOf(url) };

  if (driveId) {
    const access: DriveAccess | null = token
      ? { token }
      : process.env.GOOGLE_API_KEY
        ? { key: process.env.GOOGLE_API_KEY }
        : null;
    const resourceKey = url.searchParams.get("resourcekey");
    const found = access
      ? await readDriveFile(driveId, access, resourceKey)
      : "unavailable";
    // The API key sees only files anyone can open, so for it "not found" can
    // also be a private file: the page decides which. A picked file is one the
    // member can reach, so for the token it means the file is gone.
    if (found === "not-found" && token) return { status: "not-found" };
    const details: DriveFile | null =
      found === "unavailable" || found === "not-found" ? null : found;
    // A file Google doesn't answer for, picked by someone who just signed in
    // to it, is Google not answering.
    if (token && !details) return { status: "unreachable" };

    const preview =
      details || reach.opens !== "public"
        ? null
        : await readLinkPreview(url.href);
    const file: CheckedFile = {
      ...base,
      title: details?.name ?? preview?.title ?? "Drive file",
      kind:
        (details && kindOfMimeType(details.mimeType)) ??
        kindFromDrivePath(url) ??
        "file",
      driveFileId: driveId,
      resourceKey: details?.resourceKey ?? resourceKey,
      createdAt: details?.createdAt?.toISOString() ?? null,
      modifiedAt: details?.modifiedAt?.toISOString() ?? null,
    };
    if (reach.opens === "sign-in" && token && details) {
      return { status: "not-shared", file };
    }
    const refused = failure[reach.opens];
    if (refused) return refused;
    const domain = settings.workspaceDomain?.toLowerCase();
    const owner = details?.owner?.toLowerCase();
    return {
      status: "passed",
      file,
      outsideDrive: Boolean(
        domain && owner && owner.split("@").at(-1) !== domain,
      ),
    };
  }

  const refused = failure[reach.opens];
  if (refused) return refused;
  const preview = await readLinkPreview(url.href);
  return {
    status: "passed",
    file: {
      ...base,
      title: preview?.title ?? titleFromPath(url) ?? hostOf(url),
      kind:
        kindOfMimeType(reach.contentType) ?? kindOfPath(url.pathname) ?? "page",
      driveFileId: null,
      resourceKey: null,
      createdAt: null,
      modifiedAt: null,
    },
    outsideDrive: false,
  };
}

/** The kind a Docs address says it is, for a file Google gave no details of. */
function kindFromDrivePath(url: URL): FileKind | null {
  if (url.pathname.startsWith("/document/")) return "doc";
  if (url.pathname.startsWith("/spreadsheets/")) return "sheet";
  if (url.pathname.startsWith("/presentation/")) return "slides";
  return null;
}
