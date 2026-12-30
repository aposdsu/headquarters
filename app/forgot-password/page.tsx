import type { Metadata } from "next";
import { SavedAppName } from "@/components/saved-look";
import { ForgotForm } from "./forgot-form";

// Forgot password, built once at deploy like the sign-in screen it's opened from.

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return <ForgotForm app={<SavedAppName />} />;
}
