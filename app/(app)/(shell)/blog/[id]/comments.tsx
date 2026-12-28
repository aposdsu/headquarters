"use client";

import { Ellipsis, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { fieldClass } from "@/components/ui/field";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { COMMENT_MAX } from "@/lib/blog";
import { saidKeptFirst } from "@/lib/kept-first";
import { cn, couldnt, within15s } from "@/lib/utils";
import type { Comment } from "@/server/blog/read";
import { whenText } from "../../notifications/notification-row";
import { comment as addComment, likeComment, removeComment } from "../actions";
import { ConfirmDialog } from "../confirm-dialog";
import { AuthorAvatar, AuthorName } from "../post-parts";
import { LikeButton } from "./like-button";

/** The id of the field the action row's comment button moves to. */
export const NEW_COMMENT = "new-comment";

/** A post's comments as a conversation, each with its replies under it. */
export function Comments({
  postId,
  comments,
  off,
  nowIso,
  timeZone,
}: {
  postId: string;
  comments: Comment[];
  off: boolean;
  nowIso: string;
  timeZone: string;
}) {
  const [replyingTo, setReplyingTo] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Comment | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove(comment: Comment) {
    setBusy(true);
    try {
      const result = await within15s(removeComment({ commentId: comment.id }));
      if (!result.ok) throw new Error("Not deleted.");
      toast.success("Comment deleted.");
      setDeleting(null);
    } catch (error) {
      toast.error(couldnt("delete the comment", error));
    }
    setBusy(false);
  }

  const one = (c: Comment, thread: string) => (
    <CommentRow
      comment={c}
      when={whenText(c.at, new Date(nowIso), timeZone)}
      onReply={off ? undefined : () => setReplyingTo(thread)}
      onDelete={() => setDeleting(c)}
    />
  );
  return (
    <section
      aria-labelledby="comments-heading"
      className="mt-6 flex flex-col gap-4"
    >
      <h2
        id="comments-heading"
        className={cn("flex items-center gap-2", TYPE.sectionTitle)}
      >
        Comments <Counter>{comments.length}</Counter>
      </h2>
      {comments.length ? (
        <ul className="flex flex-col gap-4">
          {comments
            .filter((c) => !c.parentId)
            .map((c) => (
              <li key={c.id} className="flex flex-col gap-4">
                {one(c, c.id)}
                {comments.some((r) => r.parentId === c.id) && (
                  <ul className="ml-11 flex flex-col gap-4">
                    {comments
                      .filter((r) => r.parentId === c.id)
                      .map((r) => (
                        <li key={r.id}>{one(r, c.id)}</li>
                      ))}
                  </ul>
                )}
                {replyingTo === c.id && (
                  <div className="ml-11">
                    <CommentForm
                      label={`Reply to ${c.author.name}`}
                      action="Reply"
                      autoFocus
                      postId={postId}
                      parentId={c.id}
                      onSent={() => setReplyingTo(null)}
                    />
                  </div>
                )}
              </li>
            ))}
        </ul>
      ) : (
        <p className={cn("text-fg-muted", TYPE.small)}>
          {off ? "No comments yet." : "No comments yet. Be the first."}
        </p>
      )}
      {off ? (
        <p className={cn("text-fg-muted", TYPE.small)}>
          Comments are off for this post.
        </p>
      ) : (
        <CommentForm
          id={NEW_COMMENT}
          label="Add a comment"
          action="Comment"
          postId={postId}
          parentId={null}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title="Delete this comment?"
          action="Delete comment"
          danger
          busy={busy}
          onConfirm={() => void remove(deleting)}
          onClose={() => setDeleting(null)}
        >
          Its replies go with it.
        </ConfirmDialog>
      )}
    </section>
  );
}

function CommentRow({
  comment,
  when,
  onReply,
  onDelete,
}: {
  comment: Comment;
  when: string;
  /** Left out while comments are off. */
  onReply?: () => void;
  onDelete: () => void;
}) {
  const { name } = comment.author;
  return (
    <div className="flex items-start gap-3">
      <AuthorAvatar author={comment.author} size={32} />
      <div className="min-w-0 flex-1">
        <div className="flex min-h-8 items-center gap-1">
          <p className={cn("min-w-0 text-fg-muted", TYPE.small)}>
            <AuthorName author={comment.author} /> · {when}
          </p>
          {comment.canDelete && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="invisible"
                  size="icon"
                  aria-label={`More for ${name}'s comment`}
                  className="-my-1 ml-auto"
                >
                  <Ellipsis aria-hidden className="text-fg-muted" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                <DropdownMenuItem
                  onSelect={onDelete}
                  className="text-danger-fg [&_svg]:text-danger-fg"
                >
                  <Trash2 aria-hidden />
                  Delete comment…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <p className="mt-1 wrap-anywhere whitespace-pre-line">{comment.text}</p>
        <div className="mt-1 -ml-2 flex gap-1">
          <LikeButton
            what={`${name}'s comment`}
            variant="invisible"
            size="small"
            likes={comment.likes}
            liked={comment.liked}
            onLike={(liked) => likeComment({ commentId: comment.id, liked })}
          />
          {onReply && (
            <Button variant="invisible" size="small" onClick={onReply}>
              Reply
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function CommentForm({
  id,
  label,
  action,
  autoFocus = false,
  postId,
  parentId,
  onSent,
}: {
  id?: string;
  label: string;
  action: "Comment" | "Reply";
  autoFocus?: boolean;
  postId: string;
  parentId: string | null;
  onSent?: () => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // Kept until the comment is saved, so sending it again never makes two.
  const key = useRef<string>(undefined);

  async function send() {
    key.current ??= crypto.randomUUID();
    setBusy(true);
    let result;
    try {
      result = await within15s(
        addComment({ id: key.current, postId, parentId, text }),
      );
      if (!result.ok) throw new Error("Not posted.");
    } catch (error) {
      setBusy(false);
      toast.error(
        couldnt(
          action === "Reply" ? "post the reply" : "post the comment",
          error,
        ),
      );
      return;
    }
    setBusy(false);
    saidKeptFirst(result);
    key.current = undefined;
    setText("");
    onSent?.();
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim() && !busy) void send();
      }}
    >
      <textarea
        id={id}
        aria-label={label}
        placeholder={label}
        rows={2}
        maxLength={COMMENT_MAX}
        // Pressing Reply asks for this field.
        autoFocus={autoFocus}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className={cn(fieldClass(), "field-sizing-content h-auto! py-2")}
      />
      {text.trim() && (
        <Button type="submit" variant="primary" busy={busy} className="mt-2">
          {action}
        </Button>
      )}
    </form>
  );
}
