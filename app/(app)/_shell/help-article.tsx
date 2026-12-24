import { readingPage } from "@/lib/reading-page";
import { Page } from "./page-frame";

/**
 * The help text inside the app shell, for a signed-in member (and the system
 * admin, in its own shell). It's the same text as the static /help page,
 * which anyone signed out reads.
 */
export function HelpArticle({ messages }: { messages: boolean }) {
  const { html } = readingPage("help-page.md", process.env, messages);
  return (
    <Page title="Help" width="reading" titleInContent>
      <article
        className="reading-text help-text"
        // The text's h1 is the page's title, so "Skip to content" and a move
        // to the page land on it.
        dangerouslySetInnerHTML={{
          __html: html.replace(
            /^<h1 id="[^"]*"/,
            '<h1 id="page-title" tabindex="-1"',
          ),
        }}
      />
    </Page>
  );
}
