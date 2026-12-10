import { ReadingPage, readingMetadata } from "../reading-page";

export const metadata = readingMetadata("about-page.md");

export default function Page() {
  return <ReadingPage file="about-page.md" />;
}
