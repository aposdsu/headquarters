import type { Metadata } from "next";
import { SavedAppName } from "@/components/saved-look";
import { ForgotForm } from "./forgot-form";

// The system admin login's own Forgot password, built once at deploy like the
// sign-in page it's opened from.

export const metadata: Metadata = { title: "Reset your password" };

export default function SystemForgotPasswordPage() {
  return <ForgotForm app={<SavedAppName />} />;
}
