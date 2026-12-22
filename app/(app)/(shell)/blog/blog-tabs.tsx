"use client";

import { useRouter } from "next/navigation";
import { UnderlineTabs } from "@/components/ui/underline-tabs";

export type BlogTab = "feed" | "drafts" | "waiting";

/** The Blog's tabs, each at an address of its own. */
export function BlogTabs({
  value,
  drafts,
  waiting,
}: {
  value: BlogTab;
  drafts: number;
  /** Null for people who don't approve posts, who don't get the tab. */
  waiting: number | null;
}) {
  const router = useRouter();
  return (
    <UnderlineTabs
      label="Blog"
      tabs={[
        { value: "feed", label: "Feed" },
        { value: "drafts", label: "Your drafts", count: drafts },
        ...(waiting === null
          ? []
          : [
              {
                value: "waiting" as const,
                label: "Waiting for approval",
                count: waiting,
              },
            ]),
      ]}
      value={value}
      onChange={(tab) =>
        router.push(tab === "feed" ? "/blog" : `/blog?tab=${tab}`, {
          scroll: false,
        })
      }
      className="mb-4 border-b border-border-default max-md:-mx-4 max-md:px-4"
    />
  );
}
