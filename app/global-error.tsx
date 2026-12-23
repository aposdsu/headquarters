"use client";

import { AppFailed } from "@/components/app-failed";
import "./globals.css";

// The root layout itself failed. This stands in for the whole document, so it
// brings its own language, styles and body.
export default function DocumentFailed({ error }: { error: unknown }) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <AppFailed error={error} />
      </body>
    </html>
  );
}
