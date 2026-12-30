// What the list of groups and positions shows.

export type Disabled = { id: string; name: string; lastHeld: string | null };

export type ListGroup = {
  id: string;
  name: string;
  executive: boolean;
  /** Who leads it, or the leading position while nobody holds that. */
  ledBy: string | null;
  positions: { id: string; name: string; holders: string[] }[];
  disabled: Disabled[];
};

export type ListData = {
  /** The term the holders are from; null when the chapter has none. */
  term: { id: string; name: string } | null;
  next: { id: string; name: string } | null;
  /** The list shows the next term, to fill it in. */
  assigning: boolean;
  groups: ListGroup[];
  /** Disabled positions whose group was deleted. */
  gone: Disabled[];
};
