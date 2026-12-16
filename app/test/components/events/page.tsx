import { notFound } from "next/navigation";
import { connection } from "next/server";
import { EventsExamples } from "./examples";

// Test-only: the event form's parts (Time picker, Location field and
// Rich-text editor), for the screenshot tests.
export const instant = false;
export default async function EventsExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1>Event form components</h1>
      <EventsExamples />
    </main>
  );
}
