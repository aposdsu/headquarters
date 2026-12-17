/** Where a link preview's image or icon comes from: always HQ itself. */
export function previewImageSrc(url: string, part: "image" | "icon"): string {
  return `/api/link-preview/image?${new URLSearchParams({ url, part })}`;
}
