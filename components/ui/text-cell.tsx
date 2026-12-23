import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const EMAIL = /^(\S+)(@\S+)$/;

/** The words, with a place to break an email address that copying leaves out. */
function words(text: string): ReactNode {
  const [, name, domain] = EMAIL.exec(text) ?? [];
  if (!domain) return text;
  return (
    <>
      {name}
      <wbr />
      {domain}
    </>
  );
}

/**
 * A table cell of words people wrote or named: a note, an item, a place. When
 * the table is wider than its box and scrolls, the column keeps the width its
 * longest text needs on one line, up to 240px or the room beside a 128px
 * sticky column, so a line is read without scrolling back and forth. The box
 * that scrolls is the `@container`.
 *
 * The width comes from a copy of the text with no height, since a table
 * otherwise squeezes a cell to its longest word.
 */
export function TextCell({
  text,
  children,
  sticky = false,
  opens = false,
  className,
}: {
  text: string;
  /** What to draw when it isn't the text alone, such as a link. */
  children?: ReactNode;
  /** The column that stays in place, at most 128px on phones. */
  sticky?: boolean;
  /** Its row opens the text in full, so here it ends after 4 lines. */
  opens?: boolean;
  className?: string;
}) {
  const drawn = children ?? words(text);
  return (
    <td
      data-text={text}
      className={cn(
        "px-4 py-2 wrap-anywhere before:invisible before:block before:h-0 before:w-max before:overflow-hidden before:content-[attr(data-text)]",
        sticky
          ? "sticky left-0 z-10 before:max-w-[6rem] md:before:max-w-[13rem]"
          : "min-w-32 before:max-w-[calc(min(15rem,100cqw-8rem)-2rem)]",
        // A phone number or a date in figures stays on one line.
        text.length < 25 && !/\p{L}/u.test(text) && "whitespace-nowrap",
        className,
      )}
    >
      {opens ? <span className="line-clamp-4">{drawn}</span> : drawn}
    </td>
  );
}
