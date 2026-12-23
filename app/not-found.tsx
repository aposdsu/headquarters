import type { Metadata } from "next";
import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";

// What a missing page shows, including a link from a notification to
// something the member can no longer see. Placeholder copy, not yet worded by
// the designer.

export const metadata: Metadata = {
  robots: { index: false },
};

export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-[0.9375rem] leading-5.5 lg:text-sm lg:leading-5">
      {/* Here, not in the metadata above, which Next.js leaves out when a page
          finds its record gone after the app's shell was sent. */}
      <title>No longer available</title>
      <CircleAlert aria-hidden className="size-6 text-fg-muted" />
      <h1 tabIndex={-1} className="text-base leading-6 font-semibold">
        This is no longer available
      </h1>
      <p className="text-fg-muted">
        It may have been deleted, or you may not be able to see it anymore.
      </p>
      <Link href="/" className={buttonClass("default", "control", "mt-2")}>
        Go to home
      </Link>
    </main>
  );
}
