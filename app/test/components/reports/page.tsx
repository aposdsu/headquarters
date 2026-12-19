import { notFound } from "next/navigation";
import { connection } from "next/server";
import { ReportsExamples } from "./examples";

// Test-only: the report charts, for the screenshot tests.
export const instant = false;
export default async function ReportsExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1>Report components</h1>
      <ReportsExamples />
    </main>
  );
}
