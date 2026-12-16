"use client";

import { TreeFailed } from "./states";

export default function Failed({ retry }: { retry: () => void }) {
  return <TreeFailed retry={retry} />;
}
