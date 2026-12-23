import { POST_LIST_KEY } from "@/server/blog/public-files";
import { publicFile } from "@/server/blog/public-routes";

/** Every public post, for the chapter's website. */
export const GET = () =>
  publicFile(POST_LIST_KEY, "application/json; charset=utf-8", "[]");
