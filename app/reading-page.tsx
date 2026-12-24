import Link from "next/link";
import type { Metadata } from "next";
import { LogoMark } from "@/components/logo-mark";
import { readingPage } from "@/lib/reading-page";

// Shared layout for the plain reading pages (About, Privacy notice, Help).

type File = Parameters<typeof readingPage>[0];

export function readingMetadata(file: File): Metadata {
  const { title, appName } = readingPage(file);
  // Google's branding check reads the app's name in the tab title.
  return { title: title.includes(appName) ? title : `${title} · ${appName}` };
}

export function ReadingPage({
  file,
  className,
  messages,
}: {
  file: File;
  /** Extra styling for one page's text, after "reading-text". */
  className?: string;
  /** Includes the text about Messages. */
  messages?: boolean;
}) {
  const { appName, html, footerHtml } = readingPage(
    file,
    process.env,
    messages,
  );
  const padding = "px-4 md:px-6 lg:px-8";
  const column = `mx-auto w-full max-w-[720px] ${padding}`;
  return (
    <>
      <header
        className={`flex h-14 items-center justify-between border-b border-border-default ${padding}`}
      >
        <Link
          href="/"
          className="flex min-h-11 items-center gap-2 text-base font-semibold"
        >
          <LogoMark className="size-7" />
          {appName}
        </Link>
        <Link href="/" className="flex min-h-11 items-center text-link">
          Sign in
        </Link>
      </header>
      <main className={`${column} pt-4 md:pt-6 lg:pt-8`}>
        <article
          className={className ? `reading-text ${className}` : "reading-text"}
          dangerouslySetInnerHTML={{ __html: html }}
        />
        {footerHtml && (
          <div
            className="reading-text reading-small mt-12"
            dangerouslySetInnerHTML={{ __html: footerHtml }}
          />
        )}
      </main>
      <footer className={`${column} reading-small mt-12 pb-4 md:pb-6 lg:pb-8`}>
        <Link href="/about">About</Link> ·{" "}
        <Link href="/privacy">Privacy notice</Link>
      </footer>
    </>
  );
}
