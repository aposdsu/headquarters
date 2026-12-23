import Link from "next/link";
import { QrCode } from "@/components/qr-code";
import { StartPostHog, ThrowButton } from "./start";

// A page with a member's details everywhere a page can hold them, for the test
// of what PostHog is sent.
export default function PostHogTestPage() {
  return (
    <main className="flex flex-col items-start gap-4 p-4">
      <h1>What PostHog is sent</h1>
      <StartPostHog />
      <p title="Jordan Lee">Jordan Lee</p>
      <Link
        href="/test/posthog/5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10?q=jordan"
        prefetch={false}
        aria-label="More for Jordan Lee"
        id="member-5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10"
      >
        Open Jordan Lee
      </Link>
      <a href="mailto:jordan@example.org">Email</a>
      <label>
        Search <input name="q" placeholder="Jordan" defaultValue="jordan" />
      </label>
      <button type="button" aria-label="Remove Jordan Lee">
        Remove
      </button>
      <ThrowButton />
      <QrCode value="https://hq.example.org/check-in/JORDAN" />
    </main>
  );
}
