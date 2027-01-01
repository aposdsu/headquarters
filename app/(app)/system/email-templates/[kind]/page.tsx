import { notFound } from "next/navigation";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { EMAIL_PREVIEWS } from "@/server/email/previews";
import { repositoryLink } from "@/server/services/list";
import { requireSystemPage } from "@/server/system-page-access";
import { Page } from "../../../_shell/page-frame";
import { PreviewFrame } from "./preview-frame";

// One type of email as a recipient gets it, built by the code that sends it on
// made-up sample data. Nothing here sends, queues or looks anyone up.
export const instant = false;

export default async function EmailTemplatePage({
  params,
}: PageProps<"/system/email-templates/[kind]">) {
  await requireSystemPage();
  const { kind } = await params;
  const entry = EMAIL_PREVIEWS.find((p) => p.kind === kind);
  if (!entry) notFound();
  const { subject, html } = entry.build();
  return (
    <Page
      title={entry.name}
      width="list"
      backLabel="Email templates"
      backHref="/system/email-templates"
      sub={entry.when}
    >
      <p className={cn("text-fg-muted", TYPE.small)}>Subject</p>
      <p className={cn("mb-4", TYPE.itemTitle)}>{subject}</p>
      <PreviewFrame html={html} title={`${entry.name} preview`} />
      <p className={cn("mt-4", TYPE.small)}>
        <a
          href={repositoryLink(entry.source)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-link underline"
        >
          View source on GitHub
          <span className="sr-only">, opens in a new tab</span>
        </a>
      </p>
    </Page>
  );
}
