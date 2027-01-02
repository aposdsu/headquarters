import { cache } from "react";
import type { Database } from "../db/index.ts";
import { loadAccess, type Access } from "./check.ts";

/**
 * A member's access for drawing a page, read once however many of the page's
 * parts ask (React's per-render cache). Only for reads that draw a page: an
 * action that changes who may do what reads with `loadAccess`, so what it
 * checked is never reused after it has changed something.
 */
export const loadAccessForRender: (
  db: Database,
  memberId: string,
) => Promise<Access> = cache(loadAccess);
