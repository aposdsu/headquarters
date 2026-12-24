import { SkeletonRows } from "@/components/ui/skeleton";

export const LoadingEmoji = () => (
  <div role="status" aria-label="Loading emoji…">
    <SkeletonRows />
  </div>
);
