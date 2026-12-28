import type { FeatureEntry } from "../list.ts";

export default {
  order: 360,
  area: "news",
  name: "blog",
  label: "Blog",
  // Placeholder copy, not yet worded by the designer.
  covers:
    "The Blog, writing and approving posts, author pages, Settings › Blog, and blog posts in Search",
  paths: ["/blog", "/settings/chapter/blog"],
} as const satisfies FeatureEntry;
