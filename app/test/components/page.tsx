import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PageFrame } from "@/app/(app)/_shell/page-frame";
import { WaitsForSwitch } from "@/components/waits-for-switch";
import { RequirementExamples } from "./requirement-examples";

// Test-only: fixed examples of HQ's components, for the screenshot tests in
// tests/screenshots/, each component in each state. Production never serves it: the proxy answers 404 for /test/*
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
      <section
        data-testid="page-title-testing"
        aria-label="Page title for a feature being tested"
      >
        <PageFrame title="Calendar reading" width="list" testing />
      </section>
      <section
        data-testid="page-title-plain"
        aria-label="Page title for a feature that is out"
      >
        <PageFrame title="Events" width="list" />
      </section>
      <section aria-label="A setting that waits for a switch">
        <WaitsForSwitch what="Two-step sign-in for members" />
      </section>
    </main>
  );
}
