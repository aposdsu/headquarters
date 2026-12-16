import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PageFrame } from "@/app/(app)/_shell/page-frame";
import { ChecklistProgress, ChecklistRow } from "@/components/checklist-row";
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
      <section data-testid="checklist" aria-label="Checklist steps">
        <div className="mb-2">
          <ChecklistProgress done={1} total={3} label="Required steps done" />
        </div>
        <ul className="overflow-hidden rounded-md border border-border-default bg-canvas">
          <ChecklistRow
            title="Terms"
            done
            description="Fall 2026 · current"
            href="#checklist"
          />
          <ChecklistRow
            title="Groups and positions"
            done={false}
            description="Your executive board, committees and the positions in each."
            href="#checklist"
            button="Add groups"
          />
          <ChecklistRow
            title="Executive board and Treasurer"
            done={false}
            description="Choose which group is your executive board, and which position is the Treasurer."
            href="#checklist"
            locked="Add groups and positions first."
          />
          <ChecklistRow
            title="Invite members"
            done={false}
            optional
            description="Invite people one at a time, or import a spreadsheet."
            href="#checklist"
          />
        </ul>
      </section>
      <section aria-label="A setting that waits for a switch">
        <WaitsForSwitch what="Two-step sign-in for members" />
      </section>
    </main>
  );
}
