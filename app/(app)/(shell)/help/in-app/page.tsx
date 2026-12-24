import { featureShown } from "@/server/features/page";
import { HelpArticle } from "../../../_shell/help-article";

// What a signed-in member sees at /help: the proxy rewrites there when there
// is a session cookie.
export const instant = false;
export default async function HelpInApp() {
  return <HelpArticle messages={await featureShown("messages")} />;
}
