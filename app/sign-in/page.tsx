import { AuthScreen } from "@/components/auth-screen";
import { SavedAppName, SavedMark, SavedTitle } from "@/components/saved-look";
import { SignInForm } from "./sign-in-form";

// The sign-in screen, built once at deploy, so it never wakes the database
// (Neon's free plan has limited compute hours, and visitors who aren't signed
// in shouldn't use them up). Its name, mark and title come from the look kept
// in the shared cache as it's served. The proxy shows it at `/` to anyone with no session
// cookie, without changing the address.

export default function SignInPage() {
  return (
    <AuthScreen
      mark={<SavedMark className="mx-auto block size-12" />}
      heading={
        <>
          Sign in to <SavedAppName />
        </>
      }
    >
      <SavedTitle title={(name) => `Sign in to ${name}`} />
      <SignInForm />
    </AuthScreen>
  );
}
