import type { ComponentProps, ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** One button that sends these fields. */
export function Act({
  action,
  fields,
  children,
  ...button
}: {
  action: ComponentProps<"form">["action"];
  fields: Record<string, string>;
  children: ReactNode;
  "aria-label": string;
}) {
  return (
    <form action={action}>
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" size="small" {...button}>
        {children}
      </Button>
    </form>
  );
}
