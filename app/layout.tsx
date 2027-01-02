import type { Metadata, Viewport } from "next";
import { KeptFormsExpiry } from "@/components/signed-out/kept-forms-expiry";
import { THEME_COLOR } from "@/lib/theme-color";
import { ServiceWorker } from "./service-worker";
import "./globals.css";

export const metadata: Metadata = {
  // The icon routes send these on to the current look's icons (app/icons).
  icons: {
    icon: [
      { url: "/icons/favicon-32.png", sizes: "32x32", type: "image/png" },
      { url: "/icons/favicon-16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  // Draws under the phone's rounded corners and home indicator, so the
  // safe-area insets the bars add are real.
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: THEME_COLOR.light },
    { media: "(prefers-color-scheme: dark)", color: THEME_COLOR.dark },
  ],
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        {children}
        <KeptFormsExpiry />
        {/* Read at build: each deploy installs a worker with its own offline page. */}
        <ServiceWorker version={process.env.VERCEL_GIT_COMMIT_SHA ?? "local"} />
      </body>
    </html>
  );
}
