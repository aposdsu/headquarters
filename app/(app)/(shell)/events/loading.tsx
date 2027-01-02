import { Page } from "../../_shell/page-frame";
import { ListSkeleton } from "./list-skeleton";

// Events while it loads, shown the moment the tab is tapped.
export default function EventsLoading() {
  return (
    <Page title="Events" width="full">
      <ListSkeleton />
    </Page>
  );
}
