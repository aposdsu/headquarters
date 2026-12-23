import { Page } from "../../../../_shell/page-frame";
import { TableShape } from "../../loading-shape";

// The Budgets tab while it loads. In its own group, so it covers only the list
// and not each budget's own page.
export default function BudgetsLoading() {
  return (
    <Page title="Money" width="list">
      <TableShape />
    </Page>
  );
}
