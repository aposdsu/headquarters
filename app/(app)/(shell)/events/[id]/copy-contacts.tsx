"use client";

import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/**
 * Copies every signed-up member's email or phone number in one click. A
 * button shows only when there's something the viewer may see to copy.
 */
export function CopyContacts({
  emails,
  phones,
}: {
  emails: string[];
  phones: string[];
}) {
  const copy = (values: string[], what: string) =>
    navigator.clipboard.writeText(values.join(", ")).then(
      () => toast.success(`Copied ${values.length} ${what}.`),
      // Placeholder copy, not yet worded by the designer.
      () => toast.error("Couldn't copy. Try again."),
    );
  return (
    <span className="flex flex-wrap gap-2">
      {emails.length > 0 && (
        <Button
          size="small"
          onClick={() => copy(emails, emails.length === 1 ? "email" : "emails")}
        >
          <Copy aria-hidden />
          Copy emails
        </Button>
      )}
      {phones.length > 0 && (
        <Button
          size="small"
          onClick={() =>
            copy(phones, phones.length === 1 ? "phone number" : "phone numbers")
          }
        >
          <Copy aria-hidden />
          Copy phone numbers
        </Button>
      )}
    </span>
  );
}
