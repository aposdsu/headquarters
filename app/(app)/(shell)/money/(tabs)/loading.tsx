import { Page } from "../../../_shell/page-frame";
import { BesideTotals, MoneyShape } from "../loading-shape";

// Money while it loads: 5 skeleton rows, under a header row from tablets up,
// with the totals' shapes. In its own group, so it covers only this page:
// the pages under Money have titles of their own. Nothing in it may wait: what
// a loading screen sends late shows as the page's own content without
// JavaScript. So it can't ask the address which tab is opening, and has the
// shape of the first.
export default function MoneyLoading() {
  return (
    <Page title="Money" width="full">
      <BesideTotals>
        <MoneyShape />
      </BesideTotals>
    </Page>
  );
}
