import { z } from "zod";
import { READERS, SORTS } from "./blog.ts";

// What the Blog's feed is narrowed and ordered by, as its address holds it,
// so a post's category or tag links to the feed filtered by it.

export const DATE_CHOICES = [
  { value: "30-days", label: "Last 30 days" },
  { value: "this-term", label: "This term" },
  { value: "last-term", label: "Last term" },
  { value: "dates", label: "Choose dates…" },
] as const;

const day = z.iso.date().or(z.literal("")).catch("");
const id = z.uuid().or(z.literal("")).catch("");
const oneOf = <T extends string>(values: readonly T[]) =>
  z.enum(values).or(z.literal("")).catch("");

const feedFilters = z.object({
  q: z.string().trim().max(200).catch(""),
  category: id,
  tag: z.string().max(50).catch(""),
  month: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
    .catch(""),
  author: id,
  readers: oneOf(READERS),
  date: oneOf(DATE_CHOICES.map((c) => c.value)),
  from: day,
  to: day,
  sort: z.enum(SORTS).catch("newest"),
});
export type FeedFilters = z.infer<typeof feedFilters>;

/** Anything the address gets wrong is left out. */
export const parseFeed = (
  params: Record<string, string | string[] | undefined>,
): FeedFilters => feedFilters.parse(params);

export const NO_FILTERS = parseFeed({});

/** The address's query: only what's on. */
export function feedQuery(filters: FeedFilters): string {
  const on = Object.entries(filters).filter(
    ([key, value]) => value && value !== NO_FILTERS[key as keyof FeedFilters],
  );
  return new URLSearchParams(on).toString();
}

/** How many filters are on. The search and the order aren't filters. */
export const filtersOn = (f: FeedFilters): number =>
  [f.category, f.tag, f.month, f.author, f.readers, f.date].filter(Boolean)
    .length;
