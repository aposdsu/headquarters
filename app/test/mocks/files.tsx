import type { Mocks } from "@/server/mocks/index";
import { signDownload } from "@/server/storage/client";

// The files in the mock's bucket.

export async function Files({
  mock,
  at,
}: {
  mock: Mocks["r2"];
  at: (time: Date) => string;
}) {
  if (!mock.isUsed)
    return (
      <p>
        Not in use: this site keeps its files in a real bucket of its own, or at
        a test address, so nothing set here changes them.
      </p>
    );
  const files = await Promise.all(
    (await mock.files()).map(async (file) => ({
      ...file,
      link: await signDownload(file.bucket, file.key),
    })),
  );
  return (
    <>
      <h3 className="font-semibold">Files HQ keeps</h3>
      {files.length === 0 && <p>None yet.</p>}
      <ul aria-label="Files HQ keeps" className="flex flex-col gap-1">
        {files.map(({ key, type, size, at: saved, link }) => (
          <li key={key}>
            <a href={link} className="underline">
              {key}
            </a>
            , {type}, {size} bytes{" "}
            <span className="text-fg-muted">{at(saved)} UTC</span>
          </li>
        ))}
      </ul>
    </>
  );
}
