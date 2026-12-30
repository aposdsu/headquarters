import { format, parseISO, subDays } from "date-fns";
import type { FeedFilters } from "../../lib/blog-feed.ts";
import { getChapterSettings } from "../chapter-settings.ts";
import { chapterToday } from "../chapter-time.ts";
import type { Database } from "../db/index.ts";
import type { Access } from "../permissions/check.ts";
import { listTerms, termForToday } from "../terms.ts";
import {
  listAuthors,
  listBlogPosts,
  listCategories,
  listMonths,
  type PostCard,
} from "./read.ts";
import { allIn } from "../in-turn.ts";

// The Blog's feed as its page and its endless list ask for it.

export type FeedBatch = {
  posts: PostCard[];
  next: string | null;
  total: number;
};

/** This term, and the one before it. */
async function termsNow(db: Database) {
  const [all, now] = await allIn(db, [
    async () => listTerms(db),
    async () => termForToday(db),
  ]);
  const at = all.findIndex((t) => t.id === now?.id);
  return at < 0
    ? { current: undefined, last: undefined }
    : { current: all[at], last: all[at + 1] };
}

async function datesOf(
  db: Database,
  { date, from, to }: FeedFilters,
): Promise<{ from?: string; to?: string }> {
  if (!date) return {};
  if (date === "dates") return { from, to };
  if (date === "30-days") {
    const today = chapterToday((await getChapterSettings(db)).timeZone);
    return { from: format(subDays(parseISO(today), 30), "yyyy-MM-dd") };
  }
  const terms = await termsNow(db);
  const term = date === "this-term" ? terms.current : terms.last;
  return term ? { from: term.startsOn, to: term.endsOn } : {};
}

export async function loadFeed(
  db: Database,
  access: Access,
  filters: FeedFilters,
  after?: string,
): Promise<FeedBatch> {
  return listBlogPosts(db, access, {
    q: filters.q,
    categoryId: filters.category,
    tag: filters.tag,
    month: filters.month,
    authorId: filters.author,
    readers: filters.readers || undefined,
    sort: filters.sort,
    after,
    ...(await datesOf(db, filters)),
  });
}

/** What the Filter panel and the Archive box offer. */
export async function loadFeedChoices(db: Database) {
  const [categories, authors, months, terms, { timeZone }] = await allIn(db, [
    async () => listCategories(db),
    async () => listAuthors(db),
    async () => listMonths(db),
    async () => termsNow(db),
    async () => getChapterSettings(db),
  ]);
  return {
    categories,
    authors,
    months,
    thisTerm: !!terms.current,
    lastTerm: !!terms.last,
    timeZone,
    today: chapterToday(timeZone),
  };
}
export type FeedChoices = Awaited<ReturnType<typeof loadFeedChoices>>;
