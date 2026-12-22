import { cn } from "@/lib/utils";

/**
 * How rich text reads, in the editor and wherever it's shown. Kept apart from
 * the editor, a client component, so server pages get the classes themselves.
 */
export const RICH_TEXT = cn(
  "[&_p:not(:first-child)]:mt-2 [&_ul]:mt-2 [&_ol]:mt-2 [&_table]:mt-2 [&_img]:mt-2",
  "[&_li:not(:first-child)]:mt-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_ul]:list-disc [&_ul]:pl-6",
  "[&_h3]:mt-2 [&_h3]:text-base [&_h3]:leading-6 [&_h3]:font-semibold",
  "[&_a]:text-link [&_a]:underline",
  // On touch screens a link that stands on its own line gets a 44px tap area.
  // Padding on an inline link grows what a finger can hit without moving the
  // text around it.
  "pointer-coarse:[&_a]:py-[calc((44px_-_1lh)/2)]",
  "[&_table]:border-collapse [&_td]:border [&_td]:border-border-default [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border-default [&_th]:bg-canvas-subtle [&_th]:px-2 [&_th]:py-1 [&_th]:text-left",
  "[&_img]:h-auto [&_img]:max-w-full [&_img]:rounded-md",
  // An image's caption.
  "[&_figcaption]:mt-2 [&_figcaption]:text-[13px] [&_figcaption]:leading-[18px] [&_figcaption]:text-fg-muted md:[&_figcaption]:text-sm md:[&_figcaption]:leading-5 lg:[&_figcaption]:text-xs lg:[&_figcaption]:leading-[18px]",
);
