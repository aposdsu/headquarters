import { notFound } from "next/navigation";
import { connection } from "next/server";
import { MessagesExample } from "./example";

// Test-only: the whole Messages page on a stand-in service with made-up people.
// `?chat=` opens one of its chats, `?moment=` shows a moment such as
// "offline", and `?commands=1` adds a made-up "/" command. `?posthog=on` starts
// PostHog as on the live site, and `?posthog=off` as for a member who turned
// "Record my visits" off. Only served when APP_TEST_PAGES=1.

export const instant = false;
export default async function MessagesExamplePage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex-1 px-4 text-[0.9375rem] leading-5.5 md:px-6 md:pb-6 lg:px-4 lg:pb-4 lg:text-sm lg:leading-5">
      <MessagesExample timeZone="America/Los_Angeles" />
    </main>
  );
}
