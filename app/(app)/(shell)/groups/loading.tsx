import { Page } from "../../_shell/page-frame";

// Groups and positions while it loads: a box with an empty header band and 5
// skeleton rows at the tree's levels, with no lines.
export default function GroupsLoading() {
  return (
    <Page title="Groups and positions" width="list">
      <div
        aria-busy
        className="overflow-hidden rounded-md border border-border-default bg-canvas"
      >
        <div
          aria-hidden
          className="h-12 border-b border-border-default bg-canvas-subtle"
        />
        {[0, 1, 2, 2, 0].map((level, i) => (
          <div
            key={i}
            aria-hidden
            style={{ paddingLeft: 16 + 24 * level }}
            className="border-t border-border-muted py-4 pr-4 first-of-type:border-t-0"
          >
            <div className="h-3 w-2/5 animate-pulse rounded-full bg-canvas-subtle motion-reduce:animate-none" />
          </div>
        ))}
      </div>
    </Page>
  );
}
