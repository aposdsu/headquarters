"use client";

import { useState } from "react";
import { MoneyInput } from "@/components/money-field";
import { Field } from "@/components/ui/field";

/** The money field: in a form with "Use $95.00" and a refusal, and in a row, empty and filled. */
export function MoneyExamples() {
  const [amount, setAmount] = useState("100.00");
  const [empty, setEmpty] = useState("");
  const [filled, setFilled] = useState("85.00");
  return (
    <section
      data-testid="money-field"
      aria-label="Money field"
      className="flex flex-col gap-4 p-4"
    >
      <Field
        id="example-amount"
        label="Amount"
        aside={<span className="text-link">Use $95.00</span>}
        hint="Jordan owes $95.00 in dues and fees."
        error="Jordan owes $95.00. Enter $95.00 or less."
      >
        {(props) => (
          <MoneyInput {...props} value={amount} onChange={setAmount} />
        )}
      </Field>
      <div className="flex gap-2">
        <MoneyInput
          id="example-empty"
          aria-label="Actives"
          inRow
          placeholder="No dues"
          value={empty}
          onChange={setEmpty}
        />
        <MoneyInput
          id="example-filled"
          aria-label="PNMs"
          inRow
          placeholder="No dues"
          value={filled}
          onChange={setFilled}
        />
      </div>
    </section>
  );
}
