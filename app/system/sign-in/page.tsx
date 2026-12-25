import { SavedAppName, SavedMark, SavedTitle } from "@/components/saved-look";
import { SystemSignIn } from "./system-sign-in";

// The system admin login's own sign-in page, separate from the chapter's at
// `/`. Built once at deploy like that one, so visiting it never wakes the database.

export default function SystemSignInPage() {
  return (
    <>
      <SavedTitle title={(name) => `Sign in to ${name}`} />
      <SystemSignIn
        mark={<SavedMark className="mx-auto block size-12" />}
        heading={
          <>
            Sign in to <SavedAppName />
          </>
        }
      />
    </>
  );
}
