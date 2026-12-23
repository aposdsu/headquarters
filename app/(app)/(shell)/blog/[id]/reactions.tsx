"use client";

import { Copy, MessageCircle, Share2 } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TABLET_UP, useMedia } from "@/lib/use-media";
import type { PostPage } from "@/server/blog/read";
import { plural } from "../../groups/parts";
import { likePost, recordView } from "../actions";
import { NEW_COMMENT } from "./comments";
import { LikeButton } from "./like-button";

/** Like, Comment and Share, under a published post. */
export function Reactions({ post }: { post: PostPage }) {
  const { id } = post;
  // Counted from the page and not as it renders, which a link's prefetch does too.
  useEffect(() => {
    recordView({ postId: id }).catch(() => {});
  }, [id]);
  return (
    <div className="mt-6 flex gap-2 border-t border-border-muted pt-4">
      <LikeButton
        likes={post.likes}
        liked={post.liked}
        onLike={(liked) => likePost({ postId: id, liked })}
      />
      {post.commentsOff ? (
        <span className="inline-flex items-center gap-1 px-2 text-fg-muted">
          <MessageCircle aria-hidden className="size-4" />
          <span className="sr-only">{plural(post.comments, "comment")}</span>
          <span aria-hidden className="tabular-nums">
            {post.comments}
          </span>
        </span>
      ) : (
        <Button
          aria-label={`Comments, ${post.comments}. Write one`}
          onClick={() => document.getElementById(NEW_COMMENT)?.focus()}
        >
          <MessageCircle aria-hidden />
          <span className="tabular-nums">{post.comments}</span>
        </Button>
      )}
      <Share id={id} />
    </div>
  );
}

function Share({ id }: { id: string }) {
  const tabletUp = useMedia(TABLET_UP);
  const link = () => `${window.location.origin}/blog/${id}`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(link());
      toast.success("Link copied.");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't copy the link. Try again.");
    }
  }
  const face = (
    <>
      <Share2 aria-hidden />
      Share
    </>
  );
  if (!tabletUp) {
    return (
      <Button
        onClick={() => {
          // Closing the phone's share sheet rejects, and there's nothing to say.
          if ("share" in navigator) {
            navigator.share({ url: link() }).catch(() => {});
          } else void copy();
        }}
      >
        {face}
      </Button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button>{face}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        <DropdownMenuItem onSelect={() => void copy()}>
          <Copy aria-hidden />
          Copy link
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
