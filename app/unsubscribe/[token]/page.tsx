import type { Metadata } from "next";
import { Unsubscribe } from "./unsubscribe";

// Where an email's "Turn off these emails" leads, signed in or not. The page
// turns them off from the browser, so a mail scanner fetching the address
// changes nothing.

export const metadata: Metadata = {
  title: "Turn off emails",
  // The address is a signed link, so no page it links to sees it.
  referrer: "no-referrer",
  robots: { index: false },
};

export default function UnsubscribePage() {
  return <Unsubscribe />;
}
