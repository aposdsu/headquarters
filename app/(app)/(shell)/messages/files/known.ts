import type { FileView } from "@/lib/messages/shapes";

// The photos and files this page has put with a message, from the device's own
// copy: they're drawn before the service has the message, and until its own
// picture is there.

const known = new Map<string, FileView>();

/** `preview` is an address of the small copy on this page; empty for a file. */
export function remember(
  file: Omit<FileView, "addresses">,
  preview: string,
): void {
  const addresses = {
    full: preview,
    small: preview || null,
    download: "",
    until: Number.MAX_SAFE_INTEGER,
  };
  known.set(file.id, { ...file, addresses });
}

/** The small copy's address on this page, for one that was added on it. */
export const previewOf = (id: string): string | undefined =>
  known.get(id)?.addresses?.small ?? undefined;

/** It was taken off, or the service's own picture shows, so this one can go. */
export function forget(id: string): void {
  const preview = previewOf(id);
  if (preview) URL.revokeObjectURL(preview);
  known.delete(id);
}

/** Tried again, it has another id. */
export function rename(from: string, to: string): void {
  const file = known.get(from);
  if (!file) return;
  known.delete(from);
  known.set(to, { ...file, id: to });
}

export const knownFile = (id: string): FileView | undefined => known.get(id);

/** What's kept of one to draw its space after the page has loaded again. */
export function outlineOf(id: string): FileView[] {
  const file = known.get(id);
  const addresses = { full: "", small: null, download: "", until: 0 };
  return file ? [{ ...file, addresses }] : [];
}
