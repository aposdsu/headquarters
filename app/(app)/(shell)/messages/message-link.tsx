"use client";

import { MessageSquare } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { choose } from "./chosen";

/** "Message" on a member's profile. */
export function MessageLink({ memberId }: { memberId: string }) {
  return (
    <Link
      href={`/messages?with=${memberId}`}
      onClick={() => choose(memberId)}
      className={buttonClass("default", "control", "w-full")}
    >
      <MessageSquare aria-hidden />
      Message
    </Link>
  );
}
