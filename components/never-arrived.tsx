import Link from "next/link";

// Without JavaScript, content that finishes after its loading screen was sent
// arrives hidden, and the stylesheet shows it. When the lookup instead finds
// nothing to show or fails, no content arrives, and only a script could draw
// the answer. The server can't know that yet when it sends the page, so the
// browser works it out: React numbers each loading screen's marker (B:n) and
// its content (S:n) alike, in hex.

// Far more loading screens than any page has.
const NUMBERS = Array.from({ length: 64 }, (_, n) => n.toString(16));

const UNFILLED = [
  ...NUMBERS.map((n) => `body:has(template#B\\:${n}):not(:has(#S\\:${n}))`),
  // It failed before the loading screen was sent.
  'body:has(template[data-dgst]:not([data-dgst="BAILOUT_TO_CLIENT_SIDE_RENDERING"]))',
];

// A redirect still arrives without JavaScript, so there's nothing to say.
const CSS = `${UNFILLED.map(
  (when) => `${when}:not(:has(#__next-page-redirect)) [data-never-arrived]`,
).join(",")}{display:block}`;

export function NeverArrived({ atHome = false }: { atHome?: boolean }) {
  return (
    <noscript>
      <style>{CSS}</style>
      <p
        data-never-arrived
        className="mb-4 hidden rounded-md border border-border-default bg-canvas-subtle px-3 py-2"
      >
        HQ can&apos;t show this page without JavaScript. Turn it on in your
        browser and open the page again
        {atHome ? (
          "."
        ) : (
          <>
            , or{" "}
            <Link href="/" className="text-link underline">
              go to Home
            </Link>
            .
          </>
        )}
      </p>
    </noscript>
  );
}
