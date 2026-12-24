"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { SignedOut } from "@/components/signed-out/signed-out";
import { useKeptRows } from "@/components/signed-out/use-kept-rows";
import { Button } from "@/components/ui/button";

type Row = { key: string };
const SAVED: Row[] = [{ key: "Alpha" }, { key: "Bravo" }];

/**
 * A form with a list that isn't ready until the page hears "list-ready", and
 * its Save button outside it, as in an event page's header. It's tall, so a
 * finger can scroll from inside the form. "Sent" says what was sent.
 */
export function LateListExample() {
  const [rows, setRows] = useState(SAVED);
  const [ready, setReady] = useState(false);
  const [sent, setSent] = useState<string>();
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const listen = () => setReady(true);
    window.addEventListener("list-ready", listen);
    return () => window.removeEventListener("list-ready", listen);
  }, []);
  return (
    <>
      <SignedOut owner="example" />
      <Button type="submit" form="late-list">
        Save
      </Button>
      <p>
        Sent: <output>{sent ?? "nothing yet"}</output>
      </p>
      <form
        id="late-list"
        className="min-h-[200vh]"
        onSubmit={(event) => {
          event.preventDefault();
          setSent(rows.map((r) => r.key).join(", "));
        }}
      >
        <ul ref={list} aria-label="List">
          {rows.map((r) => (
            <li key={r.key}>{r.key}</li>
          ))}
        </ul>
        {ready && <KeptList list={list} rows={rows} onRestore={setRows} />}
      </form>
    </>
  );
}

function KeptList({
  list,
  rows,
  onRestore,
}: {
  list: RefObject<HTMLUListElement | null>;
  rows: Row[];
  onRestore: (rows: Row[]) => void;
}) {
  useKeptRows(list, {
    label: "List",
    rows,
    saved: SAVED,
    nameOf: () => "",
    onRestore,
  });
  return null;
}
