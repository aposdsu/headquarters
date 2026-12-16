import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "@/server/db";
import { getUploadSettings } from "@/server/storage/files";
import { Preparer } from "./preparer";

// Test-only: prepares a file the way HQ does before asking for an upload
// link, so the e2e suite can check the shrinking in a real browser. It
// sends nothing anywhere. Production never serves it: the proxy answers 404
// for /test/* unless APP_TEST_PAGES=1, and so does the page.

export const instant = false;
export default async function UploadsTestPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  const settings = await getUploadSettings(getDb());
  const n = (value: number) => value.toLocaleString("en-US");
  return (
    <main className="flex flex-col gap-4 p-4">
      <h1>Prepare an upload</h1>
      <p>
        Photo level: longest side {n(settings.photo.longestSide)} px, quality{" "}
        {settings.photo.quality}
      </p>
      <p>
        Graphic level: longest side {n(settings.graphic.longestSide)} px,
        quality {settings.graphic.quality}
      </p>
      <Preparer settings={settings} />
    </main>
  );
}
