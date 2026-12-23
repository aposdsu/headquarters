import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { getChapterSettings } from "../chapter-settings.ts";
import { formatChapterTime } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import {
  members,
  positions,
  sharedFileFolders,
  sharedFiles,
} from "../db/schema.ts";
import { Forbidden } from "../actions/define.ts";
import {
  checkLinkedFile,
  whyNotOpening,
  type LinkedFile,
} from "../links/check.ts";
import { takeRead } from "../links/previews.ts";
import { readableUrl } from "../../lib/links/address.ts";
import { memberName } from "../members/name.ts";
import { loadAccess } from "../permissions/check.ts";
import { loadPositionNames } from "../position-names.ts";
import { driveFileId, readSignedInAddress } from "./drive.ts";
import type { FileKind } from "./kinds.ts";

// What the Add file dialog finds out about a link before "Add file" turns on,
// through the link check every linked file uses. The same check runs again
// when the file is added, so nothing the browser says is taken on trust.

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
      /** Its page in Manage shared files with its preview open, for "Show it". */
      href: string;
      /** Shown as "Added by Priya Raman on Mar 12, in Rush week." */
      addedBy: string;
      addedOn: string;
      /** The folder it's in; null at the top level. */
      folder: string | null;
    }
  /** The picker was signed in to an account that isn't a position account the member holds. */
  | { status: "wrong-account"; accounts: string[] };

export type CheckInput = { url: string; accessToken?: string | undefined };

/**
 * The chapter accounts of these positions: the ones a member holds today, as
 * their access gives them, so a finished transition moves them straight away.
 */
export async function positionAccountsOf(
  db: Database,
  positionIds: string[],
): Promise<{ position: string; account: string }[]> {
  if (positionIds.length === 0) return [];
  const rows = await db
    .select({ id: positions.id, account: positions.accountEmail })
    .from(positions)
    .where(
      and(
        inArray(positions.id, positionIds),
        isNotNull(positions.accountEmail),
      ),
    )
    .orderBy(positions.name);
  const called = await loadPositionNames(db);
  return rows.flatMap((r) =>
    r.account ? [{ position: called.get(r.id)!, account: r.account }] : [],
  );
}

/**
 * Why a permission from Google's file picker can't be used, or null when it
 * signs in a position account the member holds. Throws `Forbidden` when they
 * hold none.
 */
export async function refusePicker(
  db: Database,
  memberId: string,
  token: string,
): Promise<
  | { status: "unreachable" }
  | { status: "wrong-account"; accounts: string[] }
  | null
> {
  const { positionIds } = await loadAccess(db, memberId);
  const accounts = await positionAccountsOf(db, positionIds);
  if (accounts.length === 0) throw new Forbidden();
  const address = await readSignedInAddress(token);
  if (!address) return { status: "unreachable" };
  return accounts.some((a) => a.account.toLowerCase() === address)
    ? null
    : {
        status: "wrong-account",
        accounts: [...new Set(accounts.map((a) => a.account))],
      };
}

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
    const refused = await refusePicker(db, memberId, token);
    if (refused) return refused;
  }

  const driveId = driveFileId(url);
  const key = driveId ? `drive:${driveId}` : url.href;
  const settings = await getChapterSettings(db);
  const [existing] = await db
    .select({
      slug: sharedFiles.slug,
      folder: sharedFileFolders.name,
      folderSlug: sharedFileFolders.slug,
      member: {
        firstName: members.firstName,
        preferredFirstName: members.preferredFirstName,
        lastName: members.lastName,
      },
      addedAt: sharedFiles.addedAt,
    })
    .from(sharedFiles)
    .innerJoin(members, eq(members.id, sharedFiles.addedByMemberId))
    .leftJoin(sharedFileFolders, eq(sharedFileFolders.id, sharedFiles.folderId))
    .where(eq(sharedFiles.key, key));
  if (existing) {
    return {
      status: "already-added",
      href: `/files/manage${existing.folderSlug ? `/${existing.folderSlug}` : ""}${existing.slug ? `?file=${existing.slug}` : ""}`,
      addedBy: memberName(existing.member),
      addedOn: formatChapterTime(existing.addedAt, settings.timeZone, "MMM d"),
      folder: existing.folder,
    };
  }

  if (options.countRead !== false && !(await takeRead(db, memberId))) {
    return { status: "unreachable" };
  }

  const checked = await checkLinkedFile(db, url.href, { accessToken: token });
  if (checked.opens === "yes") {
    return {
      status: "passed",
      file: savedAs(checked.file, key),
      outsideDrive: Boolean(
        settings.workspaceDomain &&
        checked.file.owner &&
        !checked.file.inChapterDrive,
      ),
    };
  }
  // A picked file only some people can open: HQ can offer to turn on link sharing.
  if (
    checked.opens === "no" &&
    checked.why === "sign-in" &&
    token &&
    checked.file
  ) {
    return { status: "not-shared", file: savedAs(checked.file, key) };
  }
  return { status: whyNotOpening(checked) };
}

/** The file as the dialog shows it and the list saves it. */
function savedAs(file: LinkedFile, key: string): CheckedFile {
  return {
    url: file.url,
    key,
    title: file.title,
    kind: file.kind,
    site: file.site,
    driveFileId: file.driveFileId,
    resourceKey: file.resourceKey,
    createdAt: file.createdAt?.toISOString() ?? null,
    modifiedAt: file.modifiedAt?.toISOString() ?? null,
  };
}
