import Link from "next/link";
import type { ReactNode } from "react";
import { LogoMark } from "@/components/logo-mark";
import { smallText } from "@/components/ui/input-field";
import { cn } from "@/lib/utils";

// DESIGN.md › Layout › Sign-in page, and Forgot password, setting a new one:
// a 340px centred column 48px from the top on `canvas`, the 48px logo mark,
// a 24/32 heading, then the screen's own content, and the footer links.

/** The `canvas-subtle` box the fields sit in, 16px below what's above it. */
export const panelClass =
  "mt-4 flex flex-col gap-4 rounded-md border border-border-default bg-canvas-subtle p-4 lg:p-5";

export function AuthScreen({
  heading,
  line,
  children,
}: {
  heading: string;
  /** The small line under the heading. */
  line?: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="flex flex-1 flex-col items-center bg-canvas px-4 pt-12 pb-8">
      <div className="w-full max-w-[340px]">
        <LogoMark className="mx-auto block size-12" />
        <h1
          id="page-title"
          tabIndex={-1}
          className="mt-4 text-center text-2xl leading-8 font-normal outline-none"
        >
          {heading}
        </h1>
        {line && (
          <p className={cn("mt-1 text-center text-fg-muted", smallText)}>
            {line}
          </p>
        )}
        {children}
        <p className={cn("mt-6 text-center text-fg-muted", smallText)}>
          <Link href="/about" className="hover:underline">
            About
          </Link>
          {" · "}
          <Link href="/privacy" className="hover:underline">
            Privacy notice
          </Link>
        </p>
      </div>
    </main>
  );
}

/** A link in these screens' own text, such as "Back to sign in". */
export const authLinkClass = "text-link hover:underline";
