import Link from "next/link";
import type { Metadata } from "next";
import { readingPage } from "@/lib/reading-page";

// DESIGN.md › Layout › Screens designed so far › Reading pages.

type File = Parameters<typeof readingPage>[0];

export function readingMetadata(file: File): Metadata {
  const { title, appName } = readingPage(file);
  // Google's branding check reads the app's name in the tab title.
  return { title: title.includes(appName) ? title : `${title} · ${appName}` };
}

// The placeholder mark until the chapter uploads a logo (DESIGN.md › Logo mark
// and app icon): the monogram at 68% on the chapter color.
function LogoMark() {
  return (
    <span className="logo-mark size-7 shrink-0">
      <svg viewBox="0 0 512 512" aria-hidden="true" className="size-full">
        <rect width="512" height="512" style={{ fill: "var(--chapter)" }} />
        <g
          style={{ fill: "var(--on-chapter)" }}
          transform="translate(256 256) scale(1.36) translate(-256 -256)"
        >
          <path d="M127 196H151V245H199V196H223V316H199V267H151V316H127Z" />
          <path
            fillRule="evenodd"
            d="M249 256a63.5 63.5 0 1 0 127 0a63.5 63.5 0 1 0-127 0ZM274 256a38.5 38.5 0 1 0 77 0a38.5 38.5 0 1 0-77 0Z"
          />
          <path d="M334.8 271.2L382.8 319.2L365.2 336.8L317.2 288.8Z" />
        </g>
      </svg>
    </span>
  );
}

export function ReadingPage({ file }: { file: File }) {
  const { appName, html, footerHtml } = readingPage(file);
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
          <LogoMark />
          {appName}
        </Link>
        <Link href="/" className="flex min-h-11 items-center text-link">
          Sign in
        </Link>
      </header>
      <main className={`${column} pt-4 md:pt-6 lg:pt-8`}>
        <article
          className="reading-text"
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
