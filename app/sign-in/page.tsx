import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth-screen";
import { staticAppName } from "@/lib/reading-page";
import { SignInForm } from "./sign-in-form";

// The sign-in screen, built once at deploy, so it never wakes the database
// (Neon's free plan has limited compute hours, and visitors who aren't signed
// in shouldn't use them up). The proxy shows it at `/` to anyone with no session
// cookie, without changing the address.

const heading = `Sign in to ${staticAppName()}`;

export const metadata: Metadata = { title: heading };

export default function SignInPage() {
  return (
    <AuthScreen heading={heading}>
      <SignInForm />
    </AuthScreen>
  );
}
