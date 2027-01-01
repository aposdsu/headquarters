import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth-screen";
import { SavedAppName, SavedTitle } from "@/components/saved-look";
import { staticAppName } from "@/lib/reading-page";
import { SignInForm } from "./sign-in-form";

// The sign-in screen, built once at deploy, so it never wakes the database
// (Neon's free plan has limited compute hours, and visitors who aren't signed
// in shouldn't use them up). Its mark is drawn by the icons route, and the
// browser fills in the saved name (SavedAppName). The proxy shows it at `/` to anyone with no session
// cookie, without changing the address.

export const metadata: Metadata = { title: `Sign in to ${staticAppName()}` };

export default function SignInPage() {
  return (
    <AuthScreen
      twoColumns
      heading={
        <>
          Sign in to <br className="hidden lg:block" />
          <SavedAppName />
        </>
      }
    >
      <SavedTitle before="Sign in to " />
      <SignInForm />
    </AuthScreen>
  );
}
