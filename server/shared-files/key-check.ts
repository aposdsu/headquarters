import { z } from "zod";
import { readableUrl } from "../../lib/links/address.ts";
import { driveFileId, readDriveFile } from "./drive.ts";

// Whether Google's Drive API answers an API key about a file anyone with the
// link can open: the question the daily check of shared files rests on. It
// asks exactly as that check does. Its lines are made to be pasted somewhere
// public, so they never hold the key, or the file's id, name or owner.

export type KeyCheck = {
  /** Google gave an answer worth recording. */
  ok: boolean;
  lines: string[];
};

const FileAnswer = z.object({
  mimeType: z.string().optional(),
  trashed: z.boolean().optional(),
  owners: z.array(z.object({ emailAddress: z.string().optional() })).optional(),
  driveId: z.string().optional(),
  modifiedTime: z.string().optional(),
});
const ErrorAnswer = z.object({
  error: z.object({
    status: z.string().optional(),
    errors: z.array(z.object({ reason: z.string().optional() })).optional(),
  }),
});

/** Google's code for a refusal, such as "notFound"; never its message, which can quote the file. */
function refusalReason(body: unknown): string | null {
  const parsed = ErrorAnswer.safeParse(body);
  if (!parsed.success) return null;
  const { errors, status } = parsed.data.error;
  const reason = errors?.[0]?.reason ?? status;
  return reason && /^\w+$/.test(reason) ? reason : null;
}

const yesNo = (value: unknown) => (value ? "yes" : "no");

export async function checkDriveKey(
  link: string,
  options: { key: string | undefined; fetcher?: typeof fetch },
): Promise<KeyCheck> {
  const { key, fetcher = fetch } = options;
  if (!key) {
    return { ok: false, lines: ["GOOGLE_API_KEY isn't set on this computer."] };
  }
  const url = readableUrl(link.trim());
  const id = url && driveFileId(url);
  if (!id) {
    return {
      ok: false,
      lines: [
        "That link is not a Google Drive file. Copy the link from Drive.",
      ],
    };
  }

  const resourceKey = url.searchParams.get("resourcekey");
  const lines = [`Resource key sent: ${yesNo(resourceKey)}`];
  let status: number | null = null;
  const file = await readDriveFile(
    id,
    { key },
    resourceKey,
    async (input, init) => {
      const response = await fetcher(input, init);
      status = response.status;
      lines.push(`Google's status: ${status}`);
      const body: unknown = await response
        .clone()
        .json()
        .catch(() => null);
      const details = FileAnswer.safeParse(body);
      if (response.ok && details.success) {
        const { mimeType, trashed, owners, driveId, modifiedTime } =
          details.data;
        lines.push(
          `Kind of file: ${mimeType ?? "not given"}`,
          `Trashed: ${yesNo(trashed)}`,
          `Owner's address given: ${yesNo(owners?.[0]?.emailAddress)}`,
          `In a shared drive: ${yesNo(driveId)}`,
          `Last-changed time given: ${yesNo(modifiedTime)}`,
        );
      } else if (!response.ok) {
        lines.push(`Google's reason: ${refusalReason(body) ?? "none given"}`);
      }
      return response;
    },
  );
  if (status === null) lines.push("Google didn't answer.");
  const reading =
    file === "not-found" || file === "trashed"
      ? "not found"
      : file === "unavailable"
        ? "Google didn't say"
        : "open";
  lines.push(`The app would read this as: ${reading}`);
  return { ok: file !== "unavailable", lines };
}
