import type { Metadata } from "next";
import { NoLongerAvailable } from "@/components/no-longer-available";

// What a missing page shows, including a link from a notification to
// something the member can no longer see.

export const metadata: Metadata = {
  title: "No longer available",
  robots: { index: false },
};

export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-[15px] leading-[22px] lg:text-sm lg:leading-5">
      <NoLongerAvailable />
    </main>
  );
}
