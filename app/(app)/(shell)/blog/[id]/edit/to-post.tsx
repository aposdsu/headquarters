"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../../../_shell/page-frame";

/**
 * The editor's loading screen, on the way to the post itself. The loading
 * screen has already been sent by the time the server knows, and a redirect
 * then opens the post and loads it again a second later.
 */
export function ToPost({ id }: { id: string }) {
  const router = useRouter();
  const post = `/blog/${id}`;
  useEffect(() => router.replace(post), [router, post]);
  return (
    <Page title="Edit post" width="form">
      {/* Placeholder copy. */}
      <noscript>
        <p className="rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
          You can&apos;t edit this post right now.{" "}
          <Link href={post} className="text-link underline">
            Read the post
          </Link>
        </p>
      </noscript>
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas noscript:hidden"
      >
        <SkeletonRows />
      </div>
    </Page>
  );
}
