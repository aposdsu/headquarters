import type { ReactNode } from "react";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { MadeUpMessages } from "./made-up";

// Messages stays on screen as the address moves between the list and a chat, so
// it keeps one connection. The pages under it are only addresses. Its feature
// switch answers for both before either is drawn.
export const instant = false;

export default async function MessagesLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { timeZone } = await getChapterSettings(getDb());
  return (
    <>
      <MadeUpMessages timeZone={timeZone} />
      {children}
    </>
  );
}
