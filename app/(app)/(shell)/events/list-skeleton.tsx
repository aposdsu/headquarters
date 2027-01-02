import { SkeletonRows } from "@/components/ui/skeleton";

/** Loading state: 3 skeleton rows in two day boxes. */
export function ListSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy>
      {[[60, 45], [70]].map((widths, i) => (
        <section
          key={i}
          className="overflow-hidden rounded-md border border-border-default bg-canvas"
        >
          <SkeletonRows widths={widths} />
        </section>
      ))}
    </div>
  );
}
