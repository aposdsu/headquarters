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
  title: "Check in",
  robots: { index: false },
};

export const instant = false;

export default async function TypedCodePage() {
  await requireFeature("check-in");
  if (!(await getRequestActor())) redirect("/?next=%2Fcheck-in");
  const { timeZone } = await getChapterSettings(getDb());
  return <TypedCode timeZone={timeZone} />;
}
