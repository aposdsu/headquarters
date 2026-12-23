// A long list's place in the address: how many rows a phone shows
// (`?show=100`), and a table's page and rows per page (`?page=2&size=25`).

/** Rows at the start, and how many "Show more" adds. */
export const STEP = 50;

const SIZES = [25, 50, 100];
/** More than any list here holds, so an address can't ask for everything ever kept. */
const MOST = 5000;

export type Paging = { limit: number; offset: number; size: number };

const whole = (value: string | undefined) =>
  /^\d{1,6}$/.test(value ?? "") ? Number(value) : 0;

/** What to read for this address. Anything that isn't a choice falls back to the start. */
export function readPaging(query: {
  page?: string;
  size?: string;
  show?: string;
}): Paging {
  const asked = whole(query.size);
  const size = SIZES.includes(asked) ? asked : STEP;
  const show = whole(query.show);
  if (show > STEP) return { limit: Math.min(show, MOST), offset: 0, size };
  return {
    limit: size,
    offset: (Math.max(1, whole(query.page)) - 1) * size,
    size,
  };
}

/**
 * The address's query for the last page there is, when this one is past it,
 * such as after its rows were deleted. Null for any other.
 */
export function lastPageQuery(
  query: Record<string, string | undefined>,
  { offset, size }: Paging,
  total: number,
): string | null {
  if (offset < total || offset === 0) return null;
  const next = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) next.set(k, v);
  next.set("page", String(Math.max(1, Math.ceil(total / size))));
  return `?${next}`;
}
