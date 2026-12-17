// What the free-time heat map's grid and its picker share with the server:
// the half hours it shows and how a count turns into a green step.

/** The 32 half hours the map shows, 7:00 AM to 11:00 PM. */
export const SLOTS = 32;
/** The hour the first row starts at. */
export const FIRST_HOUR = 7;

/** The heat step for a cell: 0 nobody free, 4 at least 75% free. */
export function heatStep(free: number, connected: number): 0 | 1 | 2 | 3 | 4 {
  if (free <= 0 || connected <= 0) return 0;
  const share = free / connected;
  if (share < 0.25) return 1;
  if (share < 0.5) return 2;
  if (share < 0.75) return 3;
  return 4;
}
