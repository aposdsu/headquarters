import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { Page } from "../../_shell/page-frame";

// What I owe while it loads: each box's header and three skeleton rows.
export default function WhatIOweLoading() {
  return (
    <Page title="What I owe" width="list">
      <div
        aria-busy
        className="flex flex-col gap-4 md:gap-6 lg:max-w-[calc(100%-320px)]"
      >
        {["To pay", "History"].map((title) => (
          <section
            key={title}
            className="overflow-hidden rounded-md border border-border-default bg-canvas"
          >
            <h2
              className={`border-b border-border-default bg-canvas-subtle px-4 py-3 ${TYPE.sectionTitle}`}
            >
              {title}
            </h2>
            <SkeletonRows />
          </section>
        ))}
      </div>
    </Page>
  );
}
