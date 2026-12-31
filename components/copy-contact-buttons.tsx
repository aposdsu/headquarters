"use client";

import { Copy } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { within15s } from "@/lib/utils";
import type { ContactField } from "@/server/reports";

type Result = { ok: true; data: string[] } | { ok: false; error: string };

const WORDS: Record<ContactField, [one: string, many: string]> = {
  email: ["email", "emails"],
  phone: ["phone", "phones"],
};

/**
 * "Copy emails" and "Copy phones": each asks the server for every member the
 * list shows, search and filters applied (not just the rows on screen), and
 * puts them on the clipboard. `fields` holds only what the viewer may see, so
 * a field they may not see has no button.
 */
export function CopyContactButtons({
  fields,
  copy,
}: {
  fields: readonly ContactField[];
  copy: (field: ContactField) => Promise<Result>;
}) {
  const [busy, setBusy] = useState<ContactField | null>(null);

  async function run(field: ContactField) {
    if (busy) return;
    setBusy(field);
    let none = false;
    try {
      let count = 0;
      // The clipboard is written as the answer arrives, so the browser still
      // counts it as the click's doing.
      const text = within15s(copy(field), { copy: true }).then((result) => {
        none = result.ok && result.data.length === 0;
        if (!result.ok || none) throw new Error();
        count = result.data.length;
        return new Blob([result.data.join(", ")], { type: "text/plain" });
      });
      if (typeof ClipboardItem === "undefined") {
        await navigator.clipboard.writeText(await (await text).text());
      } else {
        await navigator.clipboard.write([
          new ClipboardItem({ "text/plain": text }),
        ]);
      }
      toast.success(`Copied ${count} ${WORDS[field][count === 1 ? 0 : 1]}.`);
    } catch {
      if (none) toast(`No ${WORDS[field][1]} to copy.`);
      else toast.error("Couldn't copy. Try again.");
    }
    setBusy(null);
  }

  return (
    <span className="flex flex-wrap gap-2">
      {fields.map((field) => (
        <Button
          key={field}
          size="small"
          busy={busy === field}
          onClick={() => run(field)}
        >
          {busy !== field && <Copy aria-hidden />}
          Copy {WORDS[field][1]}
        </Button>
      ))}
    </span>
  );
}
