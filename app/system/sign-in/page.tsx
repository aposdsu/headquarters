import type { Metadata } from "next";
import { staticAppName } from "@/lib/reading-page";
import { SystemSignIn } from "./system-sign-in";

// The system admin login's own sign-in page, separate from the chapter's at
// `/`. Built once at deploy like that one, so visiting it never wakes the database.

const heading = `Sign in to ${staticAppName()}`;

export const metadata: Metadata = { title: heading };

export default function SystemSignInPage() {
  return <SystemSignIn heading={heading} />;
}
