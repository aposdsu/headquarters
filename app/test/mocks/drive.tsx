import type { Mocks } from "@/server/mocks/index";
import { Act } from "./act";
import { changeDriveFile } from "./actions";

// The files HQ made in the mock Drive or was given, and what someone can do to
// them there.

export async function Drive({ mock }: { mock: Mocks["drive"] }) {
  const [files, links] = await Promise.all([mock.files(), mock.links()]);
  return (
    <>
      <h3 className="font-semibold">Links to add in HQ</h3>
      <ul className="flex flex-col gap-1">
        {links.map(({ name, url, anyone }) => (
          <li key={url}>
            {name}, {anyone ? "opens for anyone" : "private"}:{" "}
            <code className="break-all">{url}</code>
          </li>
        ))}
      </ul>
      <h3 className="font-semibold">Files HQ made or was given</h3>
      {files.length === 0 && <p>None yet.</p>}
      <ul
        aria-label="Files HQ made or was given"
        className="flex flex-col gap-2"
      >
        {files.map((file) => {
          const change = (what: string, label: string) => (
            <Act
              action={changeDriveFile}
              fields={{ id: file.id, change: what }}
              aria-label={`${label}: ${file.name}`}
            >
              {label}
            </Act>
          );
          return (
            <li key={file.id} className="flex flex-wrap items-center gap-3">
              <span>
                {file.name}, {file.mimeType}
                {file.size !== null && `, ${file.size} bytes`},{" "}
                {file.owner === null
                  ? "in the shared drive"
                  : `owned by ${file.owner}`}
                , {file.anyone ? "anyone with the link" : "private"}
                {file.trashed && ", in the trash"}
                {Object.entries(file.appProperties).map(
                  ([name, value]) => `, ${name}: ${value}`,
                )}
              </span>
              {file.anyone
                ? change("unshare", "Stop sharing")
                : change("share", "Share with anyone")}
              {file.trashed
                ? change("restore", "Restore")
                : change("trash", "Move to trash")}
              {change("delete", "Delete for good")}
            </li>
          );
        })}
      </ul>
    </>
  );
}
