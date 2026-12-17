import { Page } from "../_shell/page-frame";
import { WhatIOweBox } from "./owe/home-box";
import { SetupBox } from "./setup/home-box";

// A signed-in member's home. Signed out, the layout shows sign-in here instead.
export const instant = false;
export default function Home() {
  // The setup box, then What I owe; the member's own order comes later.
  return (
    <Page title="Home" width="full">
      <SetupBox />
      <WhatIOweBox />
    </Page>
  );
}
