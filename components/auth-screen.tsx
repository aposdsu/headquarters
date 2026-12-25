import Link from "next/link";
import type { ReactNode } from "react";
import { PageMark } from "@/components/logo-mark";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// The sign-in, forgot-password and new-password screens share a 340px centred
// column 48px from the top on `canvas`, the 48px logo mark, a 24/32 heading,
// then the screen's own content, and the footer links.

/** The `canvas-subtle` box the fields sit in, 16px below what's above it. */
export const panelClass =
  "mt-4 flex flex-col gap-4 rounded-md border border-border-default bg-canvas-subtle p-4 lg:p-5";

export function AuthScreen({
  heading,
  line,
  icon,
  mark,
  children,
}: {
  heading: ReactNode;
  /** The small line under the heading, read out when it changes. */
  line?: ReactNode;
  /** A result's 48px icon, in place of the logo mark. */
  icon?: ReactNode;
  /** The logo mark, where the page reads the saved one (SavedMark). */
  mark?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <main className="flex flex-1 flex-col items-center bg-canvas px-4 pt-12 pb-8">
      <div className="w-full max-w-[340px]">
        {icon ? (
          <span className="mx-auto flex size-12 items-center justify-center [&_svg]:size-12">
            {icon}
          </span>
        ) : (
          (mark ?? <PageMark className="mx-auto block size-12" />)
        )}
        <h1
          id="page-title"
          tabIndex={-1}
          className="mt-4 text-center text-2xl leading-8 font-normal outline-none"
        >
          {heading}
        </h1>
        {line && (
          <p
            role="status"
            className={cn("mt-1 text-center text-fg-muted", TYPE.small)}
          >
            {line}
          </p>
        )}
        {children}
        <p className={cn("mt-6 text-center text-fg-muted", TYPE.small)}>
          <Link href="/about" className="hover:underline">
            About
          </Link>
          {" · "}
          <Link href="/privacy" prefetch={false} className="hover:underline">
            Privacy notice
          </Link>
        </p>
      </div>
    </main>
  );
}

/** A link in these screens' own text, such as "Back to sign in". */
export const authLinkClass = "text-link hover:underline";
