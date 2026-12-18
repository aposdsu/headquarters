import { requireSystemPage } from "@/server/system-page-access";
import { HelpArticle } from "../../_shell/help-article";

// The same help text in the system admin's shell. Its Help link goes here,
// since the member pages don't exist for it.
export const instant = false;
export default async function SystemHelp() {
  await requireSystemPage("/system/help");
  return <HelpArticle />;
}
