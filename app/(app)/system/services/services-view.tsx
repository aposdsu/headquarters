"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ServiceLogo } from "@/components/service-logo";
import { ByWidth } from "@/components/ui/by-width";
import { TYPE } from "@/components/ui/type";
import { DESKTOP, useMedia } from "@/lib/use-media";
import { cn } from "@/lib/utils";
import type { ServiceAccount } from "@/server/services/accounts";
import {
  SERVICE_GROUPS,
  type Service,
  type ServiceSlug,
} from "@/server/services/list";
import type { Read } from "@/server/services/reading";
import { Page } from "../../_shell/page-frame";
import { RefreshButton, useServiceReadings } from "../fresh-on-visit";
import { NeedsJavaScript } from "./needs-javascript";
import {
  AccountName,
  Box,
  SkeletonBar,
  statusOf,
  StatusWord,
  timeOf,
} from "./parts";

/** "checked at 9:41 AM", from the newest answer, or "checking now". */
export function checkedWords(
  reads: Partial<Record<string, Read>>,
  checking: boolean,
  timeZone: string,
): string {
  if (checking) return "checking now.";
  const newest = Object.values(reads)
    .map((r) => r?.at)
    .filter((at): at is string => Boolean(at))
    .sort()
    .at(-1);
  return newest
    ? `checked at ${timeOf(newest, timeZone)?.split(", ").at(-1)}.`
    : "checking now.";
}

export function ServicesView({
  services,
  last,
  accounts,
  timeZone,
}: {
  services: Service[];
  last: Partial<Record<ServiceSlug, Read>>;
  accounts: Record<string, ServiceAccount>;
  timeZone: string;
}) {
  const router = useRouter();
  const desktop = useMedia(DESKTOP);
  const slugs = services.map((s) => s.slug);
  const { reads, checking, refresh } = useServiceReadings(slugs, last);
  const busy = checking.size > 0;
  const shown = (slug: ServiceSlug) => {
    const read = reads[slug];
    const answer = read?.reading.kind === "answer" ? read.reading : null;
    const latest = answer?.activity[0];
    return {
      // Nothing kept yet and still being read: the numbers' places are bars.
      loading: !read && checking.has(slug),
      status: statusOf(read),
      usage: answer?.usage ?? null,
      bad: answer?.usageBad ?? false,
      latest: latest?.what ?? null,
      at: timeOf(latest?.at ?? null, timeZone),
    };
  };

  return (
    <Page
      title="Services"
      width="full"
      sub={
        <span aria-live="polite">
          {`Everything the app runs on, ${checkedWords(reads, busy, timeZone)} The passwords are in the chapter's password manager, never here.`}
        </span>
      }
      actions={<RefreshButton busy={busy} onClick={refresh} />}
    >
      <NeedsJavaScript />
      {/* Desktop: one table, a line for each service. Tablets and phones: a
          box for each group, a row for each service. */}
      <ByWidth desktop={desktop}>
        {(wide) =>
          wide ? (
            <Box>
              <div className="overflow-x-auto">
                <table className="w-full text-sm leading-5">
                  <thead className="bg-canvas-subtle text-xs leading-4.5 text-fg-muted">
                    <tr className="h-9 text-left">
                      <th className="px-4 font-semibold">Service</th>
                      <th className="px-4 font-semibold">Status</th>
                      <th className="px-4 font-semibold">Usage</th>
                      <th className="px-4 font-semibold">Latest activity</th>
                      <th className="px-4 font-semibold">Time</th>
                      <th className="px-4 font-semibold">Account</th>
                    </tr>
                  </thead>
                  <tbody>
                    {services.map((s) => {
                      const row = shown(s.slug);
                      const href = `/system/services/${s.slug}`;
                      return (
                        <tr
                          key={s.slug}
                          className="h-11 cursor-pointer border-t border-border-muted tabular-nums hover:bg-control-hover"
                          onClick={() => router.push(href)}
                        >
                          <td className="px-4 py-2">
                            <Link
                              href={href}
                              className="flex items-center gap-2 font-semibold focus-inside"
                            >
                              <ServiceLogo
                                service={s.slug}
                                className="text-fg-muted"
                              />
                              {s.name}
                            </Link>
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap">
                            <StatusWord status={row.status} />
                          </td>
                          <td
                            className={cn(
                              "px-4 py-2",
                              row.bad && "font-semibold text-danger-fg",
                            )}
                          >
                            {row.loading ? <SkeletonBar /> : row.usage}
                          </td>
                          <td className="px-4 py-2">
                            {row.loading ? <SkeletonBar /> : row.latest}
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap">
                            {row.loading ? (
                              <SkeletonBar className="w-16" />
                            ) : (
                              row.at
                            )}
                          </td>
                          <td
                            className="max-w-56 px-4 py-2"
                            title={accounts[s.slug]?.account}
                          >
                            <AccountName account={accounts[s.slug]?.account} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Box>
          ) : (
            <div className="flex flex-col gap-6">
              {SERVICE_GROUPS.map((group) => (
                <Box key={group} title={group}>
                  <ul>
                    {services
                      .filter((s) => s.group === group)
                      .map((s) => {
                        const row = shown(s.slug);
                        return (
                          <li
                            key={s.slug}
                            className="border-t border-border-muted first:border-t-0"
                          >
                            <Link
                              href={`/system/services/${s.slug}`}
                              className="flex items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
                            >
                              <span className="min-w-0 flex-1">
                                <span className={cn("block", TYPE.itemTitle)}>
                                  {s.name}
                                </span>
                                {row.loading && (
                                  <SkeletonBar className="mt-1 w-20" />
                                )}
                                {row.usage && (
                                  <span
                                    className={cn(
                                      "block tabular-nums",
                                      TYPE.small,
                                      row.bad
                                        ? "font-semibold text-danger-fg"
                                        : "text-fg-muted",
                                    )}
                                  >
                                    {row.usage}
                                  </span>
                                )}
                                <span
                                  className={cn(
                                    "block text-fg-muted",
                                    TYPE.small,
                                  )}
                                >
                                  {s.does}
                                </span>
                                {!accounts[s.slug]?.account && (
                                  <span
                                    className={cn(
                                      "block text-attention-fg",
                                      TYPE.small,
                                    )}
                                  >
                                    Account not recorded
                                  </span>
                                )}
                              </span>
                              {row.status !== "Working" && (
                                <StatusWord status={row.status} />
                              )}
                              <ChevronRight
                                aria-hidden
                                className="size-4 shrink-0 text-fg-muted"
                              />
                            </Link>
                          </li>
                        );
                      })}
                  </ul>
                </Box>
              ))}
            </div>
          )
        }
      </ByWidth>
    </Page>
  );
}
