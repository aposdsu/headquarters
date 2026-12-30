"use client";

import {
  Ellipsis,
  MessageCircle,
  Pencil,
  Pin,
  Trash2,
  Undo2,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button, buttonClass } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { couldnt, within15s } from "@/lib/utils";
import type { PostPage } from "@/server/blog/read";
import { finishPost } from "@/lib/blog-words";
import { useOnLeave } from "@/lib/use-on-leave";
import { feature, removePost, setComments, unpublish } from "../actions";
import { ConfirmDialog } from "../confirm-dialog";

/** Whether the action went through; when it didn't, the toast says what to do. */
async function went(action: Promise<{ ok: boolean }>, what: string) {
  try {
    if ((await within15s(action)).ok) return true;
    toast.error(couldnt(what, null));
  } catch (error) {
    toast.error(couldnt(what, error));
  }
  return false;
}

/** Edit and the "…" menu, for the post's author and publishers. */
export function PostMenu({
  post,
  memberId,
}: {
  post: PostPage;
  /** Who is looking at it. */
  memberId: string;
}) {
  const router = useRouter();
  const [asking, setAsking] = useState<"unpublish" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  useOnLeave(() => {
    setAsking(null);
    setBusy(false);
  });
  const { can } = post;
  const { name } = post.author;
  const isPublic = post.readers === "public";

  async function change(
    action: Promise<{ ok: boolean }>,
    what: string,
    done: string,
  ) {
    if (await went(action, what)) toast.success(done);
  }
  async function confirm(
    action: (input: unknown) => Promise<{ ok: boolean }>,
    what: string,
    done: string,
  ) {
    setBusy(true);
    if (await went(action({ postId: post.id }), what)) {
      if (action === removePost) finishPost(memberId, post.id, true);
      toast.success(done);
      router.push("/blog");
      return;
    }
    setBusy(false);
  }

  return (
    <div className="mt-4 flex gap-2">
      {can.edit && (
        <Link href={`/blog/${post.id}/edit`} className={buttonClass()}>
          <Pencil aria-hidden />
          Edit
        </Link>
      )}
      {can.delete && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon" aria-label="More for this post">
              <Ellipsis aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-52">
            {can.feature && (
              <DropdownMenuItem
                onSelect={() =>
                  void change(
                    feature({ postId: post.id, featured: !post.featured }),
                    post.featured
                      ? "stop featuring the post"
                      : "feature the post",
                    post.featured
                      ? "Stopped featuring it."
                      : "Featured at the top of the Blog.",
                  )
                }
              >
                <Pin aria-hidden />
                {post.featured ? "Stop featuring" : "Feature at the top"}
              </DropdownMenuItem>
            )}
            {can.turnOffComments && (
              <DropdownMenuItem
                onSelect={() =>
                  void change(
                    setComments({ postId: post.id, off: !post.commentsOff }),
                    post.commentsOff ? "turn comments on" : "turn comments off",
                    post.commentsOff ? "Comments are on." : "Comments are off.",
                  )
                }
              >
                <MessageCircle aria-hidden />
                {post.commentsOff ? "Turn on comments" : "Turn off comments"}
              </DropdownMenuItem>
            )}
            {can.unpublish && (
              <DropdownMenuItem onSelect={() => setAsking("unpublish")}>
                <Undo2 aria-hidden />
                Unpublish…
              </DropdownMenuItem>
            )}
            {(can.feature || can.turnOffComments) && <DropdownMenuSeparator />}
            <DropdownMenuItem
              onSelect={() => setAsking("delete")}
              className="text-danger-fg [&_svg]:text-danger-fg"
            >
              <Trash2 aria-hidden />
              Delete…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {asking === "unpublish" && (
        <ConfirmDialog
          title={`Unpublish ${post.title}?`}
          action="Unpublish"
          busy={busy}
          onConfirm={() =>
            void confirm(
              unpublish,
              "unpublish the post",
              `Unpublished. It's in ${name}'s drafts.`,
            )
          }
          onClose={() => setAsking(null)}
        >
          It goes back to {name}&apos;s drafts. Members stop seeing it
          {isPublic && ", and it leaves the chapter website"}.
        </ConfirmDialog>
      )}
      {asking === "delete" && (
        <ConfirmDialog
          title={`Delete ${post.title}?`}
          action="Delete post"
          danger
          busy={busy}
          onConfirm={() =>
            void confirm(removePost, "delete the post", "Deleted.")
          }
          onClose={() => setAsking(null)}
        >
          This can&apos;t be undone.
          {isPublic && " It also leaves the chapter website."}
        </ConfirmDialog>
      )}
    </div>
  );
}
