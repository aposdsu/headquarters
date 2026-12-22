import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Text set in px ignores the browser's text size setting, and a breakpoint in
// px stays put while Tailwind's, in rem, move with it. Emails aren't pages, so
// their inline styles aren't checked.
const IN_CODE =
  /\b(?:text|leading)-\[(?:length:)?(?!0px)[\d.]+px\]|\btext-[\w.[\]]+\/\[[\d.]+px\]|\[(?:font-size|line-height):[\d.]+px\]|\blineHeight(?:=|: ?)\{?["'`][\d.]+px|\bfontSize(?:=|: ?)\{?["'`]?[\d.]+(?:px)?(?![\w.])|\b(?:min|max)-\[[\d.]+px\]:|\((?:min-|max-)?width ?[:<>=]+ ?[\d.]+px\)/g;
const IN_CSS =
  /(?:font-size|line-height): ?[\d.]+px|\((?:min-|max-)?width ?[:<>=]+ ?[\d.]+px\)/g;

const found = (text: string, pattern: RegExp) => text.match(pattern) ?? [];

it("sets text sizes, line heights and breakpoints in rem, not px", () => {
  const inPx = globSync("{app,components,lib}/**/*.{ts,tsx,css}").flatMap(
    (file) =>
      found(
        readFileSync(file, "utf8"),
        file.endsWith(".css") ? IN_CSS : IN_CODE,
      ).map((size) => `${file}: ${size}`),
  );
  expect(
    inPx,
    "Use the same size in rem: 13px is 0.8125rem, so text-[0.8125rem]",
  ).toEqual([]);
});

it("knows a size in px from one in rem", () => {
  expect(
    found(
      'text-[13px] md:leading-[18px] min-[480px]:block fontSize: 12 fontSize="12px" (min-width: 768px)',
      IN_CODE,
    ),
  ).toHaveLength(6);
  expect(
    found(
      'text-[0.8125rem] leading-4.5 text-[0px] min-[30rem]:block min-w-[200px] fontSize: size fontSize="0.75rem" (min-width: 48rem)',
      IN_CODE,
    ),
  ).toEqual([]);
  expect(
    found(
      'text-sm/[18px] text-[length:13px] lineHeight: "18px" (width < 480px)',
      IN_CODE,
    ),
  ).toHaveLength(4);
  expect(
    found("font-size: 13px; line-height: 1.5rem (width >= 768px)", IN_CSS),
  ).toEqual(["font-size: 13px", "(width >= 768px)"]);
});
