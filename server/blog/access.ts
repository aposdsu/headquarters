import type { PostState } from "../../lib/blog.ts";
import { can, type Access } from "../permissions/check.ts";

// Who may read and change which post. A published post is every member's to
// read; anything else is its author's alone, except that publishers read a
// post while it, or changes to it, wait for them.

type Post = {
  authorMemberId: string;
  state: PostState;
  pendingSubmittedAt: Date | null;
};

export const isPublisher = (access: Access) =>
  can(access, "publish-blog-posts");

const isAuthor = (access: Access, post: Post) =>
  post.authorMemberId === access.memberId;

/** Whether the post, or changes to it, wait for a publisher. */
export const isWaiting = (post: Pick<Post, "state" | "pendingSubmittedAt">) =>
  post.state === "submitted" || post.pendingSubmittedAt !== null;

export const canReadPost = (access: Access, post: Post) =>
  post.state === "published" ||
  isAuthor(access, post) ||
  (isWaiting(post) && isPublisher(access));

/** Its author, or a publisher once it's published. */
export const canEditPost = (access: Access, post: Post) =>
  isAuthor(access, post) || (post.state === "published" && isPublisher(access));

/** Its author, or a publisher for any post they can read. */
export const canDeletePost = (access: Access, post: Post) =>
  isAuthor(access, post) || (isPublisher(access) && canReadPost(access, post));
