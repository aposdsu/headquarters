import { Page } from "../../_shell/page-frame";

// The store while it loads: the items' grid with empty tiles.
export default function StoreLoading() {
  return (
    <Page title="Store" width="list">
      <div
        aria-busy
        className="grid grid-cols-2 gap-3 rounded-md border border-border-default p-3 md:grid-cols-3 lg:grid-cols-4"
      >
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="aspect-square animate-pulse rounded-md bg-canvas-subtle"
          />
        ))}
      </div>
    </Page>
  );
}
