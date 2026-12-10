import { ReadingPage, readingMetadata } from "../reading-page";

export const metadata = readingMetadata("privacy-notice.md");

export default function Page() {
  return <ReadingPage file="privacy-notice.md" />;
}
