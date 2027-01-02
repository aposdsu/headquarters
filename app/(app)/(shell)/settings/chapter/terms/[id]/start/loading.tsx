import { SkeletonRows } from "@/components/ui/skeleton";
import { Box } from "../../../../../groups/parts";

/** The page's boxes, each loading. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-4" aria-busy>
      {["Positions", "Role assignments", "Requirements", "Statuses"].map(
        (title) => (
          <Box key={title} title={title}>
            <li>
              <SkeletonRows />
            </li>
          </Box>
        ),
      )}
    </div>
  );
}
