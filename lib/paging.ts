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
 * What to read for the last page there is, when the address is past it, such as
 * after its rows were deleted. Null for any other. The page shows it in place:
 * a redirect would come after the page has begun to show, and browsers then load
 * it a second time a moment later.
 */
export function lastPage(paging: Paging, total: number): Paging | null {
  const { offset, size } = paging;
  if (offset < total || offset === 0) return null;
  return {
    ...paging,
    offset: Math.max(0, Math.ceil(total / size) - 1) * size,
  };
}
