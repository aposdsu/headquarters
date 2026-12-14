import type { Metadata } from "next";
import { staticAppName } from "@/lib/reading-page";
import { ForgotForm } from "./forgot-form";

// Forgot password, built once at deploy like the sign-in screen it's opened
// from (DESIGN.md › Layout › Forgot password, setting a new one).

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return <ForgotForm app={staticAppName()} />;
}
