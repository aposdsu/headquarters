import { Page } from "../../../_shell/page-frame";
import { BesideTotals, TableShape } from "../loading-shape";

// Money while it loads: the table's header row and 5 skeleton rows, with the
// totals' shapes beside them. In its own group, so it covers only this page:
// the pages under Money have titles of their own. Nothing in it may wait: what
// a loading screen sends late shows as the page's own content without
// JavaScript. So it can't ask the address which tab is opening, and has the
// shape of the first.
export default function MoneyLoading() {
  return (
    <Page title="Money" width="list">
      <BesideTotals>
        <TableShape />
      </BesideTotals>
    </Page>
  );
}
