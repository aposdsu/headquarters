"use client";

import { useState } from "react";

// The photo over an avatar's initials. A photo that fails to load is dropped,
// so the initials stay.
export function AvatarPhoto({
  url,
  onFailed,
  lazy,
}: {
  url: string;
  onFailed?: () => void;
  lazy?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === url) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a signed R2 link, already the right size
    <img
      // Before src, or a browser that reads them in turn fetches a lazy photo.
      loading={lazy ? "lazy" : undefined}
      src={url}
      alt=""
      onError={() => {
        setFailed(url);
        onFailed?.();
      }}
      className="absolute inset-0 size-full object-cover"
    />
  );
}
