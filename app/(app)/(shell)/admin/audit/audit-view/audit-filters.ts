export type Filters = {
  search: string;
  person: string;
  action: string;
  type: string;
  dates: string;
  from: string;
  to: string;
  record: string;
};

export type Option = { value: string; label: string };

export const NO_FILTERS: Filters = {
  search: "",
  person: "",
  action: "",
  type: "",
  dates: "any",
  from: "",
  to: "",
  record: "",
};
export type Address = Partial<
  Record<
    | "q"
    | "person"
    | "action"
    | "type"
    | "dates"
    | "from"
    | "to"
    | "record"
    | "sort"
    | "dir"
    | "group"
    | "page"
    | "show"
    | "entry",
    string
  >
>;

/** The filters as the address holds them. */
export function inAddress(f: Filters): Address {
  return {
    q: f.search,
    person: f.person,
    action: f.action,
    type: f.type,
    dates: f.dates === "any" ? "" : f.dates,
    from: f.from,
    to: f.to,
    record: f.record,
  };
}
