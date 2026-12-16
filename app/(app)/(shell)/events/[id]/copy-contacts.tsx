"use client";

import { Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";

/** Copies every signed-up member's email or phone number in one click. */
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
    <span className="flex gap-2">
      <Button
        size="small"
        disabled={emails.length === 0}
        onClick={() => copy(emails, emails.length === 1 ? "email" : "emails")}
      >
        <Copy aria-hidden />
        Copy emails
      </Button>
      <Button
        size="small"
        disabled={phones.length === 0}
        onClick={() =>
          copy(phones, phones.length === 1 ? "phone number" : "phone numbers")
        }
      >
        <Copy aria-hidden />
        Copy phone numbers
      </Button>
    </span>
  );
}
