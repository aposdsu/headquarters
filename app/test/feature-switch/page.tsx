import { notFound } from "next/navigation";
import { requireFeature } from "@/server/features/page";

// Test-only: a page behind the "calendar-reading" switch, so the e2e suite
// can check a switched-off feature answers not found (#27).

// It reads the request (who's signed in), so it can't be prerendered. Letting
// it block means not found is decided before anything is sent, with a 404.
export const instant = false;
export default async function FeatureSwitchTestPage() {
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  await requireFeature("calendar-reading");
  return (
    <main className="p-4">
      <h1>Calendar reading is on.</h1>
    </main>
  );
}
