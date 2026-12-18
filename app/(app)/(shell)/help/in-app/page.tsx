import { readingMetadata } from "@/app/reading-page";
import { HelpArticle } from "../../../_shell/help-article";

export const metadata = readingMetadata("help-page.md");

// What a signed-in member sees at /help: the proxy rewrites there when there
// is a session cookie.
export default function HelpInApp() {
  return <HelpArticle />;
}
