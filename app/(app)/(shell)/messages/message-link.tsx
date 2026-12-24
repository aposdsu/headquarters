"use client";

import { MessageSquare } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { useOpenChatWith } from "../../_shell/messages-bar";
import { choose } from "./chosen";

/** "Message" on a member's profile: in the small window, or on the page where there's none. */
export function MessageLink({ memberId }: { memberId: string }) {
  const openChatWith = useOpenChatWith();
  return (
    <Link
      href={`/messages?with=${memberId}`}
      onClick={(e) => {
        if (!openChatWith || e.ctrlKey || e.metaKey || e.shiftKey)
          return choose(memberId);
        e.preventDefault();
        openChatWith(memberId);
      }}
      className={buttonClass("default", "control", "w-full")}
    >
      <MessageSquare aria-hidden />
      Message
    </Link>
  );
}
