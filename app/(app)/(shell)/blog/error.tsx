"use client";

import { PageFailed } from "../members/states";

export default function BlogError({ retry }: { retry: () => void }) {
  return <PageFailed title="Blog" retry={retry} />;
}
