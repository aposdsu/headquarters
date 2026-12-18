import { SkeletonRows } from "@/components/ui/skeleton";
import { Box } from "../groups/parts";

/** A block while it loads: its header and 3 skeleton rows. */
export function BlockLoading({ title }: { title: string }) {
  return (
    <Box title={title}>
      <li aria-busy>
        <SkeletonRows />
      </li>
    </Box>
  );
}
