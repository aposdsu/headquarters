import type { Metadata } from "next";
import { SavedAppName, SavedTitle } from "@/components/saved-look";
import { staticAppName } from "@/lib/reading-page";
import { SystemSignIn } from "./system-sign-in";

// The system admin login's own sign-in page, separate from the chapter's at
// `/`. Built once at deploy like that one, so visiting it never wakes the database.

export const metadata: Metadata = { title: `Sign in to ${staticAppName()}` };

export default function SystemSignInPage() {
  return (
    <>
      <SavedTitle before="Sign in to " />
      <SystemSignIn
        heading={
          <>
            Sign in to <SavedAppName />
          </>
        }
      />
    </>
  );
}
