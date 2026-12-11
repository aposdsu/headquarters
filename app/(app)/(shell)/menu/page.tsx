import { MenuPageContent } from "../../_shell/shell";
import { Page } from "../../_shell/page-frame";

// Every destination on one page. "Open menu", More and the account button
// link here, so the menu works without JavaScript; with it they open the
// drawer, the More sheet or the account menu instead.
export default function MenuPage() {
  return (
    <Page title="Menu" width="form">
      <MenuPageContent />
    </Page>
  );
}
