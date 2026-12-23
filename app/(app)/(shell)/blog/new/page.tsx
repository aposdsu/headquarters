import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import { loadEditor } from "../editor/load-editor";
import { PostEditor } from "../editor/post-editor";

// Writing a new post, which any member may do.
export const instant = false;

export default async function NewBlogPostPage() {
  await requireFeature("blog");
  const access = await getRequestAccess();
  if (!access) notFound();
  return <PostEditor data={await loadEditor(getDb(), access)} />;
}
