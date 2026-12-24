"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { SkeletonRows } from "@/components/ui/skeleton";
import { Page } from "../../../../_shell/page-frame";

/**
 * The editor's loading screen, on the way to the post itself. The loading
 * screen has already been sent by the time the server knows, and a redirect
 * then loads a whole page a second time, where this doesn't.
 */
export function ToPost({ id }: { id: string }) {
  const router = useRouter();
  const post = `/blog/${id}`;
  useEffect(() => router.replace(post), [router, post]);
  return (
    <Page title="Edit post" width="form">
      <noscript>
        <p className="rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
          You can&apos;t edit this post, but you can{" "}
          <Link href={post} className="text-link underline">
            read it
          </Link>
          .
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
