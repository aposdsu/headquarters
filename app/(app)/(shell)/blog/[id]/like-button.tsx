"use client";

import { Heart } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn, couldnt, within15s } from "@/lib/utils";

/** A heart with its count. It fills at once, and empties again if the save fails. */
export function LikeButton({
  what,
  likes,
  liked,
  onLike,
  ...button
}: {
  /** What's liked, after "Like": "Rae's comment". The post when left out. */
  what?: string;
  likes: number;
  liked: boolean;
  onLike: (
    liked: boolean,
  ) => Promise<{ ok: true; data: { likes: number } } | { ok: false }>;
} & Pick<ButtonProps, "variant" | "size">) {
  const [now, setNow] = useState({ likes, liked });
  const [busy, setBusy] = useState(false);

  async function toggle() {
    if (busy) return;
    const before = now;
    const to = !before.liked;
    setBusy(true);
    setNow({ liked: to, likes: before.likes + (to ? 1 : -1) });
    try {
      const result = await within15s(onLike(to));
      if (!result.ok) throw new Error("Not saved.");
      setNow({ liked: to, likes: result.data.likes });
    } catch (error) {
      setNow(before);
      toast.error(
        couldnt(
          to ? `like the ${what ? "comment" : "post"}` : "remove your like",
          error,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button
      {...button}
      aria-pressed={now.liked}
      aria-label={`Like${what ? ` ${what}` : ""}, ${now.likes} ${now.likes === 1 ? "like" : "likes"}`}
      onClick={() => void toggle()}
    >
      <Heart
        aria-hidden
        className={cn(now.liked && "fill-current text-danger-fg!")}
      />
      <span className="tabular-nums">{now.likes}</span>
    </Button>
  );
}
