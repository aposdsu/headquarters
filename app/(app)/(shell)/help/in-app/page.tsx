import { HelpArticle } from "../../../_shell/help-article";

// What a signed-in member sees at /help: the proxy rewrites there when there
// is a session cookie.
export default function HelpInApp() {
  return <HelpArticle />;
}
