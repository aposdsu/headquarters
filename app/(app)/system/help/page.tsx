import { ExternalLink as ExternalLinkIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { repositoryLink } from "@/server/services/list";
import { requireSystemPage } from "@/server/system-page-access";
import { Page } from "../../_shell/page-frame";
import { Box } from "../services/parts";

// Help for the system admin's own jobs: keeping the app running, letting the
// right people in and handing it over. The members' help answers none of
// that, so it's one link away and never shown here. Every document listed is
// a file kept with the code; one that moves changes its row here.
export const instant = false;

const go = (href: string, name: string) => (
  <Link href={href} className="text-link underline">
    {name}
  </Link>
);

const out = (file: string, name: string) => (
  <a
    href={repositoryLink(file)}
    target="_blank"
    rel="noopener noreferrer"
    className="text-link underline"
  >
    {name}
    <span className="sr-only">, opens in a new tab</span>
  </a>
);

const JOBS: [string, ReactNode][] = [
  [
    "Something is broken",
    <>
      Open {go("/system", "System")}. Problems are at the top, with who they
      affect and where to fix them. If it shows none, check Open errors and
      Recent changes there, then the status links on{" "}
      {go("/system/services", "Services")}.
    </>,
  ],
  [
    "One feature isn't working",
    <>
      Turn it off in {go("/system/feature-switches", "Feature switches")} until
      it&apos;s fixed. Members stop seeing it within a minute, and nothing in it
      is deleted.
    </>,
  ],
  [
    "An admin can't sign in",
    <>
      On {go("/system/admins", "Admins")}, open the menu on their row. Reset
      two-step sign-in if they lost their phone, or force a password reset if
      someone else may know their password. Make sure it&apos;s really them
      asking.
    </>,
  ],
  [
    "A system admin can't sign in",
    <>
      On {go("/system/system-admins", "System admins")}, reset their sign-in and
      send them the setup link.
    </>,
  ],
  [
    "Something changed and you don't know why",
    <>
      Logs has every change, with who made it and when, beside the errors,
      emails and jobs from the same time.
    </>,
  ],
  [
    "Handing the app over",
    <>
      Add the new person on {go("/system/system-admins", "System admins")}. Once
      they&apos;ve signed in, follow{" "}
      {out("docs/accounts.md", "Accounts and handover")}, then remove whoever is
      leaving.
    </>,
  ],
];

const DOCUMENTS: [string, [string, string, string][]][] = [
  [
    "When something breaks",
    [
      [
        "Put the previous version back",
        "When an update broke the app.",
        "docs/runbooks/go-back-a-version.md",
      ],
      [
        "Restore a backup",
        "When data was lost or damaged.",
        "README.md#restoring-a-backup",
      ],
      [
        "Recover the system admin login",
        "When no system admin can sign in.",
        "README.md#recovering-the-system-admin-login",
      ],
      [
        "Replace a leaked key",
        "When a password or key may have been seen.",
        "docs/environment-variables.md#if-a-key-leaks",
      ],
      [
        "Fix the messages service",
        "Put it online, take it back, or change its password.",
        "docs/runbooks/messages-service.md",
      ],
      [
        "Restore one chat",
        "Put a damaged chat back as it was in the last 30 days.",
        "docs/runbooks/restore-a-chat.md",
      ],
    ],
  ],
  [
    "Accounts and handover",
    [
      [
        "Accounts and handover",
        "Who owns each service, and the steps for handing the app over.",
        "docs/accounts.md",
      ],
      [
        "Keys and settings",
        "Every key the app needs, where it's set and how to replace it.",
        "docs/environment-variables.md",
      ],
      [
        "Costs and limits",
        "What each service costs, and what happens at its limit.",
        "docs/services.md",
      ],
      [
        "Set up a new chapter",
        "Every account and key a new copy needs, in order.",
        "docs/setup-accounts.md",
      ],
    ],
  ],
  [
    "How the app works",
    [
      [
        "Product brief",
        "What the app does, for whom, and why.",
        "docs/brief.md",
      ],
      ["Design rules", "How every page looks, reads and behaves.", "DESIGN.md"],
      [
        "Data model",
        "What the app stores, and how it fits together.",
        "docs/data-model.md",
      ],
      ["Decision records", "Why the app is built the way it is.", "docs/adr"],
      [
        "Testing and environments",
        "How changes are checked before members get them.",
        "docs/testing-and-environments.md",
      ],
      [
        "Developer guide",
        "Running the app on a computer, and its commands.",
        "README.md",
      ],
      ["Roadmap", "What's built, and what comes next.", "docs/roadmap.md"],
    ],
  ],
];

export default async function SystemHelp() {
  await requireSystemPage();
  return (
    <Page
      title="Help"
      width="form"
      sub={
        <>
          For system admins: keeping the app running, letting the right people
          in, and handing it over. Members have{" "}
          {go("/help", "their own help page")}.
        </>
      }
    >
      <Box title="Common jobs">
        <ul>
          {JOBS.map(([job, what]) => (
            <li
              key={job}
              className="border-t border-border-muted px-4 py-3 first:border-t-0"
            >
              <h3 className={TYPE.itemTitle}>{job}</h3>
              <p className={cn("mt-1", TYPE.small)}>{what}</p>
            </li>
          ))}
        </ul>
      </Box>

      <h2 className={cn("mt-8", TYPE.sectionTitle)}>Documentation</h2>
      <p className={cn("mt-1 mb-3 text-fg-muted", TYPE.small)}>
        Kept with the app&apos;s code on GitHub. Each opens in a new tab.
      </p>
      <div className="flex flex-col gap-6">
        {DOCUMENTS.map(([group, documents]) => (
          <Box key={group} title={group}>
            <ul>
              {documents.map(([name, when, file]) => (
                <li
                  key={name}
                  className="border-t border-border-muted first:border-t-0"
                >
                  <a
                    href={repositoryLink(file)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
                  >
                    <span className="min-w-0 flex-1">
                      <span className={cn("block", TYPE.itemTitle)}>
                        {name}
                        <span className="sr-only">, opens in a new tab</span>
                      </span>
                      <span className={cn("block text-fg-muted", TYPE.small)}>
                        {when}
                      </span>
                    </span>
                    <ExternalLinkIcon
                      aria-hidden
                      className="size-4 shrink-0 text-fg-muted"
                    />
                  </a>
                </li>
              ))}
            </ul>
          </Box>
        ))}
      </div>
    </Page>
  );
}
