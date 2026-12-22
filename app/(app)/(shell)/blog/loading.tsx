import { Page } from "../../_shell/page-frame";
import { SkeletonCards } from "./post-card";

export default function BlogLoading() {
  return (
    <Page title="Blog" width="list">
      <div aria-busy className="flex flex-col gap-3 md:gap-4 lg:max-w-[800px]">
        <SkeletonCards />
      </div>
    </Page>
  );
}
