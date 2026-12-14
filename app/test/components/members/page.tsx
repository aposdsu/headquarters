import { notFound } from "next/navigation";
import { connection } from "next/server";
import { MembersExamples } from "./examples";

// Test-only: the Members page's components (#50), for the screenshot tests.
export const instant = false;
export default async function MembersExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1>Members components</h1>
      <MembersExamples />
    </main>
  );
}
