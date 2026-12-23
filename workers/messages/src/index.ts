export { ChapterMessages } from "./object.ts";
export { LinkReader } from "./link-reader.ts";

export default {
  async fetch() {
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
