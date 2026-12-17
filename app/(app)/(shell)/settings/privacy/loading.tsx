import { SkeletonRows } from "@/components/ui/skeleton";

export default function PrivacySettingsLoading() {
  return (
    <div
      aria-busy
      className="overflow-hidden rounded-md border border-border-default"
    >
      <SkeletonRows />
    </div>
  );
}
