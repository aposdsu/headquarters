import type { Metadata } from "next";
import { NewEmail } from "./new-email";

// Where the link to a system admin's new sign-in email leads, in the sign-in
// layout. Built once at deploy: the page opens the link from the browser, so a
// mail scanner fetching the address doesn't change anyone's email.

export const metadata: Metadata = {
  title: "Confirm your email",
  // The address holds the one-time token, so no page it links to sees it.
  referrer: "no-referrer",
  robots: { index: false },
};

export default function SystemNewEmailPage() {
  return <NewEmail />;
}
