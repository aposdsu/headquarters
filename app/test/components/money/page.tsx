import { notFound } from "next/navigation";
import { connection } from "next/server";
import { MoneyExamples } from "./examples";

// Test-only: the money field in its states, for the screenshot tests.
export const instant = false;
export default async function MoneyExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1>Money components</h1>
      <MoneyExamples />
    </main>
  );
}
