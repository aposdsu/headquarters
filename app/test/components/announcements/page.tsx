import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AnnouncementExamples } from "./examples";

// Test-only: the announcement banner strips, the pop-up window and the
// form's two optional sections with fixed data, for the screenshot tests in
// tests/screenshots/. Like ../page.tsx, only served when APP_TEST_PAGES=1.

export const instant = false;
export default async function AnnouncementExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return <AnnouncementExamples />;
}
