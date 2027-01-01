import { Newspaper } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { Page } from "../../_shell/page-frame";
import { EmptyBox } from "./empty-box";

/** No such post, or none this member may open, which look the same. */
export function PostNotFound() {
  return (
    <Page title="Post not found" width="reading">
      <PostNotFoundBox />
    </Page>
  );
}

/** What the page says, also shown in the details panel beside Notifications. */
export function PostNotFoundBox() {
  return (
    <EmptyBox icon={Newspaper} title="This post doesn't exist or was deleted.">
      <Link href="/blog" className={buttonClass()}>
        Back to Blog
      </Link>
    </EmptyBox>
  );
}
