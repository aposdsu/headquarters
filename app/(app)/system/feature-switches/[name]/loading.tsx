import { BoardSkeleton, FeaturePageSkeleton } from "../board-skeleton";

// On a computer a feature's address is the list with it chosen; on tablets and
// phones it's the feature's own page.
export default function FeatureSwitchLoading() {
  return (
    <>
      <div className="max-lg:hidden">
        <BoardSkeleton />
      </div>
      <div className="lg:hidden">
        <FeaturePageSkeleton />
      </div>
    </>
  );
}
