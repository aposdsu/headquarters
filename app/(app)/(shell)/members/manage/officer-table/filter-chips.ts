import {
  CONDITIONS,
  rowIsOn,
  type Column,
  type Filter,
  type LinkFilter,
} from "@/server/members/table-view";
import { signedInLabel } from "../filter-panel";

/** The chips for what a link from Reports narrowed the table to. */
export function linkChips(
  link: LinkFilter,
  asked: readonly { id: string; name: string }[],
  columns: ReadonlyMap<string, Column>,
) {
  const chips: {
    key: string;
    name: string;
    value: string;
    without: LinkFilter;
  }[] = [];
  if (link.missing) {
    chips.push({
      key: "missing",
      name: "Missing",
      value: asked.find((f) => f.id === link.missing)?.name ?? "any field",
      without: { ...link, missing: undefined },
    });
  }
  if (link.notStatus) {
    const status = columns
      .get("status")
      ?.options?.find((o) => o.value === link.notStatus);
    chips.push({
      key: "notStatus",
      name: "Status isn't",
      value: status?.label ?? "",
      without: { ...link, notStatus: undefined },
    });
  }
  return chips;
}

/** One chip per filter that's on, with the filter as it is without it. */
export function chipList(filter: Filter, columns: ReadonlyMap<string, Column>) {
  const chips: {
    key: string;
    name: string;
    value: string;
    without: Filter;
  }[] = [];
  const label = (column: string, value: string) =>
    columns.get(column)?.options?.find((o) => o.value === value)?.label ??
    value;
  for (const [key, column, name] of [
    ["status", "status", "Status"],
    ["position", "position", "Position"],
    ["pnmClass", "pnm-class", "PNM class"],
  ] as const) {
    if (!filter[key].length) continue;
    chips.push({
      key,
      name,
      value: filter[key].map((v) => label(column, v)).join(", "),
      without: { ...filter, [key]: [] },
    });
  }
  if (filter.signedIn) {
    chips.push({
      key: "signedIn",
      name: "Last signed in",
      value: signedInLabel(filter.signedIn),
      without: { ...filter, signedIn: "" },
    });
  }
  for (const [key, value] of [
    ["noEmail", "No email"],
    ["bounces", "Email bounces"],
    ["twoStepOff", "Two-step sign-in off"],
  ] as const) {
    if (!filter[key]) continue;
    chips.push({
      key,
      name: "",
      value,
      without: { ...filter, [key]: false },
    });
  }
  filter.rows.forEach((row, at) => {
    if (!rowIsOn(row)) return;
    const name =
      row.column === "name" ? "Name" : columns.get(row.column)?.label;
    const condition = CONDITIONS[row.condition as keyof typeof CONDITIONS];
    chips.push({
      key: `row-${at}`,
      name: `${name ?? "Removed field"} ${condition}`,
      value: label(row.column, row.value),
      without: { ...filter, rows: filter.rows.filter((_, i) => i !== at) },
    });
  });
  return chips;
}
