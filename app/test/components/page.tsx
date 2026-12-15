import { notFound } from "next/navigation";
import { connection } from "next/server";
import { RequirementExamples } from "./requirement-examples";

// Test-only: fixed examples of HQ's components, for the screenshot tests in
// tests/screenshots/ (#22). Each UI ticket adds examples of its own components
// in each state. Production never serves it: the proxy answers 404 for /test/*
// unless APP_TEST_PAGES=1 (server/features/gate.ts), and so does the page.

// It reads a setting at request time, so it can't be prerendered.
export const instant = false;
export default async function ComponentExamplesPage() {
  // Wait for the request first, so the setting is read when the page is
  // requested, not when it's built (CI builds without APP_TEST_PAGES).
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex flex-col gap-4 p-4">
      <h1>Component examples</h1>
      {/* A stand-in until the first real component, to prove the setup works. */}
      <section
        data-testid="fixture"
        aria-label="Fixture example"
        className="border border-foreground p-4"
      >
        <p>Fixture example</p>
      </section>
      <RequirementExamples />
    </main>
  );
}
