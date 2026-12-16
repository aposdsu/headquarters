import { Page } from "../_shell/page-frame";
import { SetupBox } from "./setup/home-box";

// A signed-in member's home. Signed out, the layout shows sign-in here instead.
export const instant = false;
export default function Home() {
  // The setup box is the only block yet.
  return (
    <Page title="Home" width="full">
      <SetupBox />
    </Page>
  );
}
