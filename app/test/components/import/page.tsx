import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ImportExamples } from "./examples";

// Test-only: the import steps' components, for the screenshot tests.
export const instant = false;
export default async function ImportExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1>Import components</h1>
      <ImportExamples />
    </main>
  );
}
