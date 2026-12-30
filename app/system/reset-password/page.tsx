import type { Metadata } from "next";
import { ResetForm } from "./reset-form";

// Set a new password from the emailed link, built once at deploy. Better Auth
// checks the link's token before sending the browser here.

export const metadata: Metadata = {
  title: "Set a new password",
  // The address holds the one-time token, so no page it links to sees it.
  referrer: "no-referrer",
  robots: { index: false },
};

export default function SystemResetPasswordPage() {
  return <ResetForm />;
}
