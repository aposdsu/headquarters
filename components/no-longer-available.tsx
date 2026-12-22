import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";

// What stands where a missing record would be. Placeholder copy, not yet
// worded by the designer.
export function NoLongerAvailable() {
  return (
    <>
      <CircleAlert aria-hidden className="size-6 text-fg-muted" />
      <h1 className="text-base leading-6 font-semibold">
        This is no longer available
      </h1>
      <p className="text-fg-muted">
        It may have been deleted, or you may not be able to see it anymore.
      </p>
      <Link href="/" className={buttonClass("default", "control", "mt-2")}>
        Go to home
      </Link>
    </>
  );
}
