import Link from "next/link";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { EMAIL_PREVIEWS } from "@/server/email/previews";
import { requireSystemPage } from "@/server/system-page-access";
import { Page } from "../../_shell/page-frame";
import { Box } from "../services/parts";

// Every type of email the app sends, for the system admin to look at without
// sending one. Each opens its own page with a preview.
export const instant = false;

export default async function EmailTemplatesPage() {
  await requireSystemPage();
  return (
    <Page
      title="Email templates"
      width="list"
      sub="Every type of email the app sends, built from made-up sample data. Opening one sends nothing."
    >
      <Box>
        <ul>
          {EMAIL_PREVIEWS.map(({ kind, name, when }) => (
            <li
              key={kind}
              className="border-t border-border-muted first:border-t-0"
            >
              <div className="px-4 py-3">
                <Link
                  href={`/system/email-templates/${kind}`}
                  className={cn("text-link underline", TYPE.itemTitle)}
                >
                  {name}
                </Link>
                <p className={cn("text-fg-muted", TYPE.small)}>{when}</p>
              </div>
            </li>
          ))}
        </ul>
      </Box>
    </Page>
  );
}
