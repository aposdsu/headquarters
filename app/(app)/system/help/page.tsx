import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireSystemPage } from "@/server/system-page-access";
import { HelpArticle } from "../../_shell/help-article";

// The same help text in the system admin's shell. Its Help link goes here,
// since the member pages don't exist for it.
export const instant = false;
export default async function SystemHelp() {
  await requireSystemPage("/system/help");
  // The system admin isn't a member, so only a switch that's on for everyone.
  return <HelpArticle messages={await isOn(getDb(), "messages", null)} />;
}
