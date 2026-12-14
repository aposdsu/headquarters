import type { Metadata } from "next";
import { ResetForm } from "./reset-form";

// Set a new password, built once at deploy (DESIGN.md › Layout › Forgot
// password, setting a new one). Better Auth checks the emailed link's token
// before sending the browser here.

export const metadata: Metadata = {
  title: "Set a new password",
  // The address can hold the token until the page takes it out.
  referrer: "no-referrer",
  robots: { index: false },
};

export default function ResetPasswordPage() {
  return <ResetForm />;
}
