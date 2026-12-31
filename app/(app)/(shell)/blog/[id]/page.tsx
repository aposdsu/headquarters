import { notFound } from "next/navigation";
import { Page } from "../../../_shell/page-frame";
import { PostNotFound } from "../post-not-found";
import { postPage } from "./post-body";

// A post. Notifications opens the same post in a panel beside the list on
// tablet and desktop.
export const instant = false;

export default async function BlogPostPage({
  params,
}: PageProps<"/blog/[id]">) {
  const { id } = await params;
  const page = await postPage(id);
  if (!page) notFound();
  if (page === "gone") return <PostNotFound />;
  return (
    <Page title={page.title} width="reading" titleInContent>
      {page.body}
    </Page>
  );
}
