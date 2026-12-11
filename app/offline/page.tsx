import type { Metadata } from "next";
import { WifiOff } from "lucide-react";
import { TryAgain } from "./try-again";

// The installed app's offline page (DESIGN.md › Error states › Offline): a
// whole-page empty state. The service worker saves it with its files when it
// installs and shows it in place of any page that can't load.

export const metadata: Metadata = {
  title: "You're offline",
  robots: { index: false },
};

export default function OfflinePage() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-[15px] leading-[22px] lg:text-sm lg:leading-5">
      <WifiOff aria-hidden className="size-6 text-fg-muted" />
      <h1 className="text-base leading-6 font-semibold">You&apos;re offline</h1>
      <p className="text-fg-muted">HQ needs a connection to load this page.</p>
      <TryAgain />
    </main>
  );
}
