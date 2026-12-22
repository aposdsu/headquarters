import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { NeverArrived } from "@/components/never-arrived";

// Test-only: content that finishes after its loading screen has been sent, and
// then shows, is missing, redirects or fails, as `?then=` says; `slow` shows
// it several seconds later. A real page does this only when a lookup is slow. Only served when APP_TEST_PAGES=1.

export const instant = false;

export default async function LatePage({
  searchParams,
}: {
  searchParams: Promise<{ then?: string }>;
}) {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  const { then } = await searchParams;
  return (
    <main className="p-4">
      <NeverArrived />
      <Suspense fallback={<div aria-busy>Loading</div>}>
        <Late then={then} />
      </Suspense>
    </main>
  );
}

async function Late({ then }: { then?: string }) {
  const wait = then === "slow" ? 4000 : 500;
  await new Promise((done) => setTimeout(done, wait));
  if (then === "missing") notFound();
  if (then === "redirect") redirect("/about");
  if (then === "fail") throw new Error("A test failure, on purpose");
  return <p>The late content.</p>;
}
