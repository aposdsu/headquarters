"use client";

import { useEffect, useState } from "react";
import { focusField } from "@/lib/focus-field";

/**
 * Moves focus to the field the server refused, as the form's own checks do.
 * It waits until the field shows its error and the question asked before the
 * save has closed, which would take the focus back.
 */
export function useRefusedField() {
  const [field, setField] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (field) focusField(field.id);
  }, [field]);
  return (id: string | false | undefined) => setField(id ? { id } : null);
}
