import { Suspense } from "react";
import { Page } from "../_shell/page-frame";
import { AnnouncementsBox } from "./announcements/home-box";
import { MyProgressBox, MyProgressLoading } from "./my-progress-box";
import { WhatIOweBox } from "./owe/home-box";
import { SetupBox } from "./setup/home-box";

// A signed-in member's home. Signed out, the layout shows sign-in here instead.
// Its blocks fill two equal columns on tablet and desktop, in order.
export const instant = false;
export default function Home() {
  return (
    <Page title="Home" width="full">
      <SetupBox />
      <div className="grid gap-4 md:grid-cols-2 lg:gap-6">
        <Suspense fallback={<MyProgressLoading />}>
          <MyProgressBox />
        </Suspense>
        <Suspense>
          <AnnouncementsBox />
        </Suspense>
        <WhatIOweBox />
      </div>
    </Page>
  );
}
