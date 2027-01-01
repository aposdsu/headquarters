import Link from "next/link";
import type { ReactNode } from "react";
import { PageMark } from "@/components/logo-mark";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// The sign-in, forgot-password and new-password screens share a 340px centred
// column on `canvas` (48px from the top on phones, centred from 768px up), the
// 48px logo mark, a 24/32 heading, the screen's own content, and the footer
// links at the very bottom. The sign-in screen alone splits into two columns
// from 1024px up.

/** The `canvas-subtle` box the fields sit in, 16px below what's above it. */
export const panelClass =
  "mt-4 flex flex-col gap-4 rounded-md border border-border-default bg-canvas-subtle p-4 lg:p-5";

export function AuthScreen({
  heading,
  line,
  icon,
  twoColumns,
  children,
}: {
  heading: ReactNode;
  /** The small line under the heading, read out when it changes. */
  line?: ReactNode;
  /** A result's 48px icon, in place of the logo mark. */
  icon?: ReactNode;
  /** From 1024px up, the heading on the left and the content on the right. */
  twoColumns?: boolean;
  children?: ReactNode;
}) {
  return (
    <main className="flex flex-1 flex-col bg-canvas">
      <div className="flex items-start justify-center px-4 pt-12 md:flex-1 md:items-center md:py-6">
        <div
          className={cn(
            "w-full max-w-[340px]",
            twoColumns &&
              "lg:grid lg:max-w-[1120px] lg:grid-cols-2 lg:gap-x-16",
          )}
        >
          <div className="lg:flex lg:flex-col lg:justify-center">
            {icon ? (
              <span className="mx-auto flex size-12 items-center justify-center [&_svg]:size-12">
                {icon}
              </span>
            ) : (
              <PageMark className="mx-auto block size-12" />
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
          </div>
          <div
            className={cn(
              twoColumns && "lg:flex lg:flex-col lg:justify-center",
            )}
          >
            <div
              className={cn(
                twoColumns && "lg:mx-auto lg:w-full lg:max-w-[340px]",
              )}
            >
              {children}
            </div>
          </div>
        </div>
      </div>
      <p className={cn("py-6 text-center text-fg-muted", TYPE.small)}>
        <Link href="/about" className="hover:underline">
          About
        </Link>
        {" · "}
        <Link href="/privacy" prefetch={false} className="hover:underline">
          Privacy notice
        </Link>
      </p>
    </main>
  );
}

/** A link in these screens' own text, such as "Back to sign in". */
export const authLinkClass = "text-link hover:underline";
