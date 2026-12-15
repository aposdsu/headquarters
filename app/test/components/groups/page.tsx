import { notFound } from "next/navigation";
import { connection } from "next/server";
import { GroupsExamples } from "./examples";

// Test-only: the member picker, its chosen list, choosing one of several
// kinds and a "what changes" box, for the screenshot tests.
export const instant = false;
export default async function GroupsExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1>Groups and positions components</h1>
      <GroupsExamples />
    </main>
  );
}
