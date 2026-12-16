"use client";

import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";

// A settings group that failed to load. The Settings frame around it still
// has its title and sub-navigation, so this is only the flash.
export default function SettingsGroupFailed({ retry }: { retry: () => void }) {
  return (
    <Flash
      variant="danger"
      action={
        <button type="button" onClick={retry} className={buttonClass()}>
          Try again
        </button>
      }
    >
      HQ couldn&rsquo;t load this page. Check your connection and try again.
    </Flash>
  );
}
