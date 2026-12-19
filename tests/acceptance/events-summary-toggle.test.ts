// The words on the Events page header's Hide / Show button for desktop's
// column. Rendered to markup with calendar reading turned off and on, because
// both end-to-end servers force every switch to one state (all on, or all off
// with the calendar views off too), so "month calendar on, reading off" can't
// be reached on screen. The button takes `reading`, the same name the calendar
// uses for whether the member's own Google Calendar can show.
// Vitest.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

async function buttonWords(reading: boolean, hidden: boolean) {
  const { SummaryProvider, SummaryToggle } = await load(
    "app/(app)/(shell)/events/summary-toggle.tsx",
  );
  const html = renderToStaticMarkup(
    createElement(
      SummaryProvider,
      { hidden },
      createElement(SummaryToggle, { reading }),
    ),
  );
  const button = html.match(/<button[^>]*>([\s\S]*?)<\/button>/)?.[1] ?? "";
  return button
    .split(/<[^>]*>/)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

describe("the Events page's Hide / Show button for the column", () => {
  it("Confirm calendar reading off says Hide your sign-ups", async () => {
    expect(await buttonWords(false, false)).toBe("Hide your sign-ups");
  });

  it("Confirm calendar reading off with the column hidden says Show your sign-ups", async () => {
    expect(await buttonWords(false, true)).toBe("Show your sign-ups");
  });

  it("Confirm calendar reading on says Hide sign-ups and free time, and Show sign-ups and free time when hidden", async () => {
    expect(await buttonWords(true, false)).toBe("Hide sign-ups and free time");
    expect(await buttonWords(true, true)).toBe("Show sign-ups and free time");
  });
});
