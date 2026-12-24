import { ReadingPage, readingMetadata } from "../../reading-page";

export const metadata = readingMetadata("help-page.md");

// The copy of /help with the text about Messages. The proxy serves it at
// /help while the switch is on; on its own address it's not found.
export default function Page() {
  return <ReadingPage file="help-page.md" className="help-text" messages />;
}
