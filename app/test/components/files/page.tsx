import { notFound } from "next/navigation";
import { connection } from "next/server";
import { FilesExamples } from "./examples";

// Test-only: file rows and the Add file dialog's switch, for the screenshot
// tests.
export const instant = false;
export default async function FilesExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1>File components</h1>
      <FilesExamples />
    </main>
  );
}
