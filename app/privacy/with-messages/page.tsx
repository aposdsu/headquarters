import { ReadingPage, readingMetadata } from "../../reading-page";

export const metadata = readingMetadata("privacy-notice.md");

// The copy of /privacy with the text about Messages. The proxy serves it at
// /privacy while the switch is on; on its own address it's not found.
export default function Page() {
  return <ReadingPage file="privacy-notice.md" messages />;
}
