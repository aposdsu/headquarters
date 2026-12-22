import { Page } from "../../../_shell/page-frame";

const block = "animate-pulse bg-canvas-subtle motion-reduce:animate-none";
const bar = `h-3 rounded-full ${block}`;

/** The cover, the title and byline, then five lines of text. */
export default function BlogPostLoading() {
  return (
    <Page title="Blog" width="reading" titleInContent>
      <div aria-busy className="flex flex-col gap-4">
        <div className={`aspect-video w-full rounded-md ${block}`} />
        <div className={`${bar} h-5 w-3/5`} />
        <div className={`${bar} w-1/3`} />
        <div className={`${bar} w-[90%]`} />
        <div className={`${bar} w-[95%]`} />
        <div className={`${bar} w-4/5`} />
        <div className={`${bar} w-[92%]`} />
        <div className={`${bar} w-[70%]`} />
      </div>
    </Page>
  );
}
