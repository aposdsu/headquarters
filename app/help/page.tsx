import { ReadingPage, readingMetadata } from "../reading-page";

export const metadata = readingMetadata("help-page.md");

// What anyone sees. A signed-in member gets the same text inside the app shell
// (the proxy sends them to /help/in-app), so the way back to the app is
// always there.
export default function Page() {
  return <ReadingPage file="help-page.md" className="help-text" />;
}
