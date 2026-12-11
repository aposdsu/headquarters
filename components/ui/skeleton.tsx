// DESIGN.md › Loading: skeleton rows, a bar each, in a box's row shape.
export function SkeletonRows({ widths = [60, 45, 70] }: { widths?: number[] }) {
  return (
    <div aria-hidden>
      {widths.map((w, i) => (
        <div
          key={i}
          className="border-t border-border-muted px-4 py-4 first:border-t-0"
        >
          <div
            style={{ width: `${w}%` }}
            className="h-3 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none"
          />
        </div>
      ))}
    </div>
  );
}
