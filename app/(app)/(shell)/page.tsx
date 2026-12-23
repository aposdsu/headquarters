import { Suspense, type ReactNode } from "react";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import {
  homeBlocks,
  homeTermLine,
  startingBlocks,
  type HomeBlockId,
} from "@/server/home-blocks";
import { getRequestAccess } from "@/server/request";
import { Page } from "../_shell/page-frame";
import { AnnouncementsBox } from "./announcements/home-box";
import { SharedFilesBox } from "./files/home-box";
import { BlockLoading } from "./home/block-loading";
import { EventsToSignUpBox, UpcomingEventsBox } from "./home/event-blocks";
import { HomeBlocks } from "./home/home-blocks";
import { MyProgressBox } from "./my-progress-box";
import { WhatIOweBox } from "./owe/home-box";
import { SetupBox } from "./setup/home-box";
import { MyTasksBox } from "./tasks/home-box";
import { NeedsJavaScript } from "./tasks/needs-javascript";

// A signed-in member's home. Signed out, the layout shows sign-in here instead.
// It is the member's blocks, in their order (see home/home-blocks.tsx).
export const instant = false;
export default function Home() {
  return (
    <Page title="Home" width="full">
      {/* Outside the Suspense: what streams in needs a script to appear. */}
      <NeedsJavaScript />
      <Suspense fallback={<HomeLoading />}>
        <HomeBody />
      </Suspense>
    </Page>
  );
}

/** Each block's content. A block loads on its own, so a slow one holds up no other. */
const BLOCKS: Record<HomeBlockId, ReactNode> = {
  "my-progress": <MyProgressBox />,
  announcements: <AnnouncementsBox />,
  "my-tasks": <MyTasksBox />,
  "what-i-owe": <WhatIOweBox />,
  "upcoming-events": <UpcomingEventsBox />,
  "events-to-sign-up": <EventsToSignUpBox />,
  "shared-files": <SharedFilesBox />,
};

async function HomeBody() {
  const access = await getRequestAccess();
  if (!access) return null;
  const db = getDb();
  const [blocks, customizable, term] = await Promise.all([
    homeBlocks(db, access),
    isOn(db, "home-page", access),
    homeTermLine(db),
  ]);
  const slots: Partial<Record<HomeBlockId, ReactNode>> = {};
  for (const { id, name, shown } of blocks) {
    if (!shown) continue;
    slots[id] = (
      <Suspense fallback={<BlockLoading title={name} />}>{BLOCKS[id]}</Suspense>
    );
  }
  return (
    <HomeBlocks
      blocks={blocks}
      startingOrder={startingBlocks(blocks)}
      slots={slots}
      customizable={customizable}
      term={
        term && (
          <>
            <span className="font-semibold text-fg-default">{term.name}</span>
            {term.week && ` · Week ${term.week.number} of ${term.week.of}`}
          </>
        )
      }
      above={<SetupBox />}
    />
  );
}

/** Home while its blocks are chosen: the first two blocks, loading. */
function HomeLoading() {
  return (
    <div className="grid gap-4 md:grid-cols-[repeat(auto-fit,minmax(min(15rem,100%),1fr))] lg:gap-6">
      <BlockLoading title="My progress" />
      <BlockLoading title="Announcements" />
    </div>
  );
}
