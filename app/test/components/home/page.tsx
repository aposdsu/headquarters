import { notFound } from "next/navigation";
import { connection } from "next/server";
import { HomeExamples } from "./examples";

// Test-only: Home with its blocks and Customize home, and the event rows, for
// the screenshot tests.
export const instant = false;
export default async function HomeExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1>Home components</h1>
      <HomeExamples />
    </main>
  );
}
