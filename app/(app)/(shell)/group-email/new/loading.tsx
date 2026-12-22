import { Page } from "../../../_shell/page-frame";

// New email draws its form at once when it arrives, so there's no skeleton.
export default function NewEmailLoading() {
  return (
    <Page title="New email" width="form">
      <div aria-busy />
    </Page>
  );
}
