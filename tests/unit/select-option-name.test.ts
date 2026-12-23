import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { Select } from "@/components/ui/select.tsx";

// Radix's list opens in a portal, which a render to markup leaves out, so its
// parts are stood in for by plain elements that keep what they're given.
vi.mock("radix-ui", async (original) => {
  const real = await original<typeof import("radix-ui")>();
  const React = await import("react");
  function plain(tag: string, own: object = {}) {
    function Plain({ children, ...props }: { children?: React.ReactNode }) {
      const kept = Object.entries({ ...own, ...props }).filter(([name]) =>
        name.startsWith("aria-"),
      );
      return React.createElement(tag, Object.fromEntries(kept), children);
    }
    return Plain;
  }
  return {
    ...real,
    Select: {
      Root: plain("div"),
      Trigger: plain("button"),
      Value: plain("span"),
      Icon: plain("span"),
      Portal: plain("div"),
      Content: plain("div"),
      Viewport: plain("div"),
      Separator: plain("hr"),
      Item: plain("li", { "aria-labelledby": "first-line" }),
      ItemIndicator: plain("i"),
      ItemText: plain("b"),
    },
  };
});

it("names an option by both its lines, and one with a single line by that", () => {
  const html = renderToStaticMarkup(
    createElement(Select, {
      value: "",
      onChange: () => {},
      options: [
        { value: "dues", label: "Spring dues", description: "$85.00 left" },
        { value: "fee", label: "Retreat fee" },
      ],
    }),
  );
  const [dues, fee] = html.match(/<li[^>]*>[\s\S]*?<\/li>/g)!;
  expect(dues).toMatch(/^<li>/);
  expect(dues).toContain("$85.00 left");
  expect(fee).toMatch(/^<li aria-labelledby="first-line">/);
});
