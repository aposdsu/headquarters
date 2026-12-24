import { notFound } from "next/navigation";
import { connection } from "next/server";
import { LateListExample } from "./example";

// Test-only: a form that gets back what was changed after signing in again,
// whose list is ready when the test says so. Like ../page.tsx, only served
// when APP_TEST_PAGES=1.

export const instant = false;

export default async function SignedOutExamplePage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="p-4">
      <h1>Signed out example</h1>
      <LateListExample />
    </main>
  );
}
