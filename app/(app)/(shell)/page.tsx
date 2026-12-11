import { Page } from "../_shell/page-frame";

// A signed-in member's home. Signed out, the layout shows sign-in here instead.
export default function Home() {
  // The home page's blocks are their own ticket.
  return <Page title="Home" width="full" />;
}
