"use client";

import { useEffect, useState } from "react";

let saved: Promise<string | null> | undefined;

/** The saved name, read once per page load from the install manifest. */
function savedName(): Promise<string | null> {
  saved ??= fetch("/manifest.webmanifest", {
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  })
    .then((response) => (response.ok ? response.json() : null))
    .then((manifest: { name?: unknown } | null) =>
      typeof manifest?.name === "string" ? manifest.name : null,
    )
    .catch(() => null);
  return saved;
}

function useSavedName(fallback: string): string {
  const [name, setName] = useState(fallback);
  useEffect(() => {
    let current = true;
    void savedName().then((found) => {
      if (current && found) setName(found);
    });
    return () => {
      current = false;
    };
  }, []);
  return name;
}

export function SavedName({ fallback }: { fallback: string }) {
  return <span>{useSavedName(fallback)}</span>;
}

export function SavedTabTitle({
  before,
  fallback,
}: {
  before: string;
  fallback: string;
}) {
  const name = useSavedName(fallback);
  useEffect(() => {
    document.title = `${before}${name}`;
  }, [before, name]);
  return null;
}
