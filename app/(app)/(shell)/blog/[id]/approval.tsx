"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { NOTE_MAX } from "@/lib/blog";
import { cn, couldnt, within15s } from "@/lib/utils";
import type { PostPage } from "@/server/blog/read";
import { useOnLeave } from "@/lib/use-on-leave";
import { actionBar } from "../../groups/parts";
import { approve, sendBack } from "../actions";
import { dayAndTime } from "../when";

/** In the bottom bar its label wraps rather than being cut. */
const barButton =
  "max-lg:h-auto md:max-lg:h-auto max-lg:min-h-11 max-lg:px-4 max-lg:py-1 max-lg:font-semibold max-lg:whitespace-normal";

/** A post that waits for approval: what a publisher may do, or its author's wait. */
export function Approval({
  post,
  submitted,
  timeZone,
}: {
  post: PostPage;
  /** The day it was submitted: "Sun, Mar 14". */
  submitted: string;
  timeZone: string;
}) {
  const router = useRouter();
  const [approving, setApproving] = useState(false);
  const [sending, setSending] = useState(false);
  useOnLeave(() => {
    setApproving(false);
    setSending(false);
  });
  const { name } = post.author;

  if (!post.can.approve) {
    return (
      <Flash variant="info" className="mb-4">
        Waiting for approval. You&apos;ll get a notification when it&apos;s
        published or sent back.
      </Flash>
    );
  }

  async function publish() {
    setApproving(true);
    let failure: unknown = null;
    const result = await within15s(approve({ postId: post.id })).catch(
      (error: unknown) => {
        failure = error;
        return null;
      },
    );
    if (!result?.ok) {
      toast.error(couldnt("publish the post", failure));
    } else if (result.data.state === "scheduled") {
      toast.success(
        `Scheduled for ${dayAndTime(result.data.publishAt!.toISOString(), timeZone)}.`,
      );
      router.push("/blog?tab=waiting");
      return;
    } else {
      toast.success(
        // Members are told about a post once, however often it's published.
        result.data.state === "published" && result.data.told
          ? `Published. ${name} and members were notified.`
          : `Published. ${name} was notified.`,
      );
    }
    setApproving(false);
  }

  return (
    <>
      <Flash
        variant="attention"
        className="mb-4"
        action={
          <div
            data-bottom-bar
            className={cn(
              "flex gap-2 max-lg:flex-wrap lg:basis-full lg:pl-6",
              actionBar,
            )}
          >
            <Button
              variant="primary"
              busy={approving}
              onClick={() => void publish()}
              className={cn(barButton, "max-lg:flex-1 md:max-lg:flex-none")}
            >
              {approving ? "Publishing…" : "Approve and publish"}
            </Button>
            <Button
              disabled={approving}
              onClick={() => setSending(true)}
              className={barButton}
            >
              Send back…
            </Button>
          </div>
        }
      >
        <strong className="font-semibold">{name}</strong>{" "}
        {post.waiting?.changes
          ? `changed this published post on ${submitted}. Members see the published version until you approve the changes.`
          : `submitted this for approval on ${submitted}.`}
      </Flash>
      {sending && <SendBack post={post} onClose={() => setSending(false)} />}
    </>
  );
}

function SendBack({ post, onClose }: { post: PostPage; onClose: () => void }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { name } = post.author;
  const first = name.split(" ")[0];

  async function send() {
    if (!note.trim()) {
      setError(`Write a note so ${first} knows what to change.`);
      return;
    }
    setBusy(true);
    try {
      const result = await within15s(sendBack({ postId: post.id, note }));
      if (!result.ok) throw new Error("Not sent back.");
      toast.success(`Sent back to ${name}.`);
      router.push("/blog?tab=waiting");
      return;
    } catch (error) {
      setBusy(false);
      toast.error(couldnt("send the post back", error));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        title={`Send back ${post.title}`}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button variant="primary" busy={busy} onClick={() => void send()}>
              Send back
            </Button>
          </>
        }
      >
        <Field
          id="send-back-note"
          label={`Note to ${first}`}
          hint={`Say what to change. ${first} sees it above the post.`}
          error={error}
        >
          {(props) => (
            <textarea
              {...props}
              rows={4}
              maxLength={NOTE_MAX}
              value={note}
              onChange={(e) => {
                setNote(e.target.value);
                setError(undefined);
              }}
              className={cn(fieldClass(error), "h-auto! py-2")}
            />
          )}
        </Field>
      </DialogContent>
    </Dialog>
  );
}
