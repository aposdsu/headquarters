import type { FeatureEntry } from "../list.ts";

export default {
  order: 395,
  name: "blog",
  label: "Blog",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "The Blog, writing and approving posts, author pages, Chapter settings › Blog, and blog posts in Search",
  paths: ["/blog", "/settings/chapter/blog"],
} as const satisfies FeatureEntry;
