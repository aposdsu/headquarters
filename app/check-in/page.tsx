import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { getRequestActor } from "@/server/request";
import { TypedCode } from "./typed";

// The address the organiser's screen gives with the code to type, for
// members on a call or anyone who can't scan. It doesn't know the event until
// the code is typed.

export const metadata: Metadata = {
  robots: { index: false },
};

export const instant = false;

// The title is on the page, not in its metadata: Next.js keeps a page's metadata
// when it turns out not to exist, next to the not-found page's own title.
export default async function TypedCodePage() {
  await requireFeature("check-in");
  if (!(await getRequestActor())) redirect("/?next=%2Fcheck-in");
  const { timeZone } = await getChapterSettings(getDb());
  return (
    <>
      <title>Check in</title>
      <TypedCode timeZone={timeZone} />
    </>
  );
}
