"use client";

import { useEffect, useEffectEvent, useState } from "react";

/** How long after the last key the list is asked for. */
const WAIT = 500;

/** A day, and not a year still being typed: the browser gives 0002 and 0020 on the way to 2027. */
const whole = (day: string) => /^(19|[2-9]\d)\d\d-\d\d-\d\d$/.test(day);

/**
 * The browser's own date field for a filter that applies at once. It asks half
 * a second after the last change, or on leaving the field, and only for a
 * whole date. What's being typed stays while answers to earlier dates arrive.
 */
export function DateFilter({
  value,
  start,
  onChange,
  name,
  className,
}: {
  /** The day the list is filtered by, or "". */
  value: string;
  /** How it started, which a field left empty goes back to. */
  start: string;
  /** A whole day, or null to go back to `start`. */
  onChange: (day: string | null) => void;
  name?: string;
  className?: string;
}) {
  // What's in the field while it isn't `value`, and the days asked for since.
  const [typed, setTyped] = useState<string | null>(null);
  const [asked, setAsked] = useState<string[]>([]);
  const [last, setLast] = useState(value);
  if (last !== value) {
    setLast(value);
    // Another control changed it, such as Clear filters, or this field's own
    // latest day has arrived.
    if (typed === value || !asked.includes(value)) {
      setTyped(null);
      setAsked([]);
    }
  }
  const ask = (day: string) => {
    if (day === (asked.at(-1) ?? value)) return;
    setAsked((days) => [...days, day]);
    onChange(day);
  };
  const askLater = useEffectEvent(ask);
  useEffect(() => {
    if (typed === null || !whole(typed)) return;
    const timer = setTimeout(() => askLater(typed), WAIT);
    return () => clearTimeout(timer);
  }, [typed]);

  return (
    <input
      type="date"
      name={name}
      value={typed ?? value}
      onChange={(e) => setTyped(e.target.value)}
      onBlur={() => {
        if (typed === null) return;
        if (whole(typed)) return ask(typed);
        setTyped(null);
        if (!typed && value !== start) onChange(null);
      }}
      className={className}
    />
  );
}
