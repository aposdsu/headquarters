import { notFound } from "next/navigation";
import { connection } from "next/server";
import { FamilyTreeExamples } from "./examples";

// Test-only: the family tree's components, for the screenshot tests.
export const instant = false;
export default async function FamilyTreeExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1>Family tree components</h1>
      <FamilyTreeExamples />
    </main>
  );
}
