import { z } from "zod";
import { googleUrl } from "../google/urls.ts";
import { EmailVerified } from "../google/verified.ts";
import { outsideFetch } from "../mocks/outside.ts";

// HQ's reads and one change in Google Drive for shared files. Each call is
// one the member's own request waits for, made with the short-lived
// permission Google's file picker gave them (never kept), or for a link
// anyone can open, with the internal project's API key. Errors carry the
// status only: Google's answers can quote an address.

const TIMEOUT_MS = 8_000;
const DRIVE = "https://www.googleapis.com/drive/v3/files";
const USERINFO = "https://openidconnect.googleapis.com/v1/userinfo";

const DRIVE_HOSTS = new Set(["drive.google.com", "docs.google.com"]);

/** A Drive file's id, from the address a person copies from Drive or Docs. */
export function driveFileId(url: URL): string | null {
  if (!DRIVE_HOSTS.has(url.hostname.toLowerCase())) return null;
  const inPath =
    /^\/(?:file|document|spreadsheets|presentation)\/d\/([\w-]{10,})(?:\/|$)/.exec(
      url.pathname,
    )?.[1];
  if (inPath) return inPath;
  if (url.pathname === "/open" || url.pathname === "/uc") {
    const id = url.searchParams.get("id");
    if (id && /^[\w-]{10,}$/.test(id)) return id;
  }
  return null;
}

export type DriveFile = {
  name: string;
  mimeType: string;
  resourceKey: string | null;
  /** The owner's address, when Google tells it. */
  owner: string | null;
  /** The shared drive it's in; null for a file in someone's own Drive. */
  sharedDriveId: string | null;
  createdAt: Date | null;
  modifiedAt: Date | null;
};

const File = z.object({
  name: z.string(),
  mimeType: z.string(),
  resourceKey: z.string().optional(),
  owners: z.array(z.object({ emailAddress: z.string().optional() })).optional(),
  driveId: z.string().optional(),
  createdTime: z.string().optional(),
  modifiedTime: z.string().optional(),
  trashed: z.boolean().optional(),
});

const date = (value: string | undefined) => {
  const at = value ? new Date(value) : null;
  return at && !Number.isNaN(at.getTime()) ? at : null;
};

/** How HQ asks: as the member who picked the file, or with the API key. */
export type DriveAccess = { token: string } | { key: string };

/**
 * A file's details. "not-found" when Google says there's none, which for the
 * API key can also be a private file; "trashed" when it's in the trash;
 * "unavailable" when Google didn't give them (no access, no answer, or an
 * answer HQ doesn't understand), which doesn't say the file is missing.
 */
export async function readDriveFile(
  id: string,
  access: DriveAccess,
  resourceKey?: string | null,
  fetcher: typeof fetch = outsideFetch,
): Promise<DriveFile | "not-found" | "trashed" | "unavailable"> {
  const url = new URL(googleUrl(`${DRIVE}/${encodeURIComponent(id)}`));
  url.searchParams.set(
    "fields",
    "name,mimeType,resourceKey,owners(emailAddress),driveId,createdTime,modifiedTime,trashed",
  );
  url.searchParams.set("supportsAllDrives", "true");
  const headers: Record<string, string> = {};
  if ("token" in access) headers.Authorization = `Bearer ${access.token}`;
  else url.searchParams.set("key", access.key);
  if (resourceKey)
    headers["X-Goog-Drive-Resource-Keys"] = `${id}/${resourceKey}`;
  try {
    const response = await fetcher(url, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 404) return "not-found";
    if (!response.ok) return "unavailable";
    const parsed = File.safeParse(await response.json());
    if (!parsed.success) return "unavailable";
    const file = parsed.data;
    if (file.trashed) return "trashed";
    return {
      name: file.name,
      mimeType: file.mimeType,
      resourceKey: file.resourceKey ?? null,
      owner: file.owners?.[0]?.emailAddress ?? null,
      sharedDriveId: file.driveId ?? null,
      createdAt: date(file.createdTime),
      modifiedAt: date(file.modifiedTime),
    };
  } catch {
    return "unavailable";
  }
}

/** The address the token signs in, or null when Google doesn't say or vouch for it. */
export async function readSignedInAddress(
  token: string,
  fetcher: typeof fetch = outsideFetch,
): Promise<string | null> {
  try {
    const response = await fetcher(googleUrl(USERINFO), {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const parsed = z
      .object({ email: z.string(), email_verified: EmailVerified })
      .safeParse(await response.json());
    return parsed.success ? parsed.data.email.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Sets the file to "Anyone with the link can view". False when Google refuses. */
export async function shareWithAnyone(
  id: string,
  token: string,
  fetcher: typeof fetch = outsideFetch,
): Promise<boolean> {
  try {
    const response = await fetcher(
      googleUrl(
        `${DRIVE}/${encodeURIComponent(id)}/permissions?supportsAllDrives=true`,
      ),
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ type: "anyone", role: "reader" }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      },
    );
    return response.ok;
  } catch {
    return false;
  }
}
