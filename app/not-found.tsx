import type { Metadata } from "next";
import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";

// What a missing page shows, including a link from a notification to
// something the member can no longer see (#130). Placeholder copy: not from
// the brief or DESIGN.md, for the designer to replace.

export const metadata: Metadata = {
  title: "No longer available",
  robots: { index: false },
};

export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-[15px] leading-[22px] lg:text-sm lg:leading-5">
      <CircleAlert aria-hidden className="size-6 text-fg-muted" />
      <h1 className="text-base leading-6 font-semibold">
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
