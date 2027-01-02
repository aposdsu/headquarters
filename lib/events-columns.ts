// How wide the Events page's two desktop columns are: the filters on the left
// of the calendar and the sign-ups and free time on the right.

export const COLUMN_NORMAL = 296;
export const COLUMN_MIN = 240;
export const COLUMN_MAX = 360;
/** Between a column and the calendar. */
export const COLUMN_GAP = 24;
/** The least the calendar may have, so Week's seven days stay readable. */
export const CALENDAR_MIN = 560;

/** The least row that holds one column and the calendar. */
const ONE_COLUMN_ROOM = COLUMN_MIN + COLUMN_GAP + CALENDAR_MIN + COLUMN_GAP;
/** The least row that holds both columns and the calendar. */
const BOTH_COLUMNS_ROOM = 2 * (COLUMN_MIN + COLUMN_GAP) + CALENDAR_MIN;

export type ColumnsFit = {
  /** Width in px of the filters' column; null where it isn't drawn. */
  filters: number | null;
  /** Width in px of the right column; null where it isn't drawn. */
  summary: number | null;
  /** The filters give way to the Filter button. */
  filtersGaveWay: boolean;
  /** The right column gives way to a popover. */
  summaryGaveWay: boolean;
  /** Most each column may be dragged to. */
  filtersMax: number;
  summaryMax: number;
};

/** What the two columns together may take from a row `room` px wide. */
export const roomForBothColumns = (room: number | null) =>
  (room ?? Infinity) - CALENDAR_MIN - 2 * COLUMN_GAP;

const clamp = (value: number, least: number, most: number) =>
  Math.min(most, Math.max(least, value));

/**
 * The widths the columns get in a row `room` px wide, from the widths the
 * member wants. The columns shrink evenly toward their least; where even that
 * leaves the calendar under its least, the right column goes first, then the
 * filters. A null `room` is a row not measured yet, so everything fits.
 */
export function fitColumns({
  room,
  filters,
  summary,
}: {
  room: number | null;
  /** The width wanted, or null while the column is hidden. */
  filters: number | null;
  summary: number | null;
}): ColumnsFit {
  const wantFilters =
    filters === null ? null : clamp(filters, COLUMN_MIN, COLUMN_MAX);
  const wantSummary =
    summary === null ? null : clamp(summary, COLUMN_MIN, COLUMN_MAX);
  const free = room ?? Infinity;

  let showFilters = wantFilters !== null;
  let showSummary = wantSummary !== null;
  let summaryGaveWay = false;
  if (showFilters && showSummary && free < BOTH_COLUMNS_ROOM) {
    showSummary = false;
    summaryGaveWay = true;
  }
  if (showSummary && !showFilters && free < ONE_COLUMN_ROOM) {
    showSummary = false;
    summaryGaveWay = true;
  }
  let filtersGaveWay = false;
  if (showFilters && free < ONE_COLUMN_ROOM) {
    showFilters = false;
    filtersGaveWay = true;
  }

  let f = showFilters ? wantFilters! : null;
  let s = showSummary ? wantSummary! : null;
  const gaps = (showFilters ? COLUMN_GAP : 0) + (showSummary ? COLUMN_GAP : 0);
  const available = free - CALENDAR_MIN - gaps;
  if (f !== null && s !== null && f + s > available) {
    const over = f + s - available;
    f = Math.round(f - over / 2);
    s = Math.round(s - over / 2);
    if (f < COLUMN_MIN) {
      s -= COLUMN_MIN - f;
      f = COLUMN_MIN;
    } else if (s < COLUMN_MIN) {
      f -= COLUMN_MIN - s;
      s = COLUMN_MIN;
    }
  } else if (f !== null && s === null && f > available) {
    f = Math.round(available);
  } else if (s !== null && f === null && s > available) {
    s = Math.round(available);
  }

  const most = (other: number | null) =>
    clamp(
      free - CALENDAR_MIN - gaps - (other === null ? 0 : COLUMN_MIN),
      COLUMN_MIN,
      COLUMN_MAX,
    );
  return {
    filters: f,
    summary: s,
    filtersGaveWay,
    summaryGaveWay,
    filtersMax: most(s),
    summaryMax: most(f),
  };
}
