"use client";

import { LayoutGrid } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  startTransition,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn, noAnswer, within15s } from "@/lib/utils";
import type { HomeBlock, HomeBlockId } from "@/server/home-blocks";
import { useHomeColumns } from "../../_shell/side-column-room";
import { saveHomeBlocks } from "./actions";
import { BlockLoading } from "./block-loading";
import { CustomizeHome } from "./customize-home";

// Home: the term line with Customize, then the member's blocks in their
// order. Blocks fill two equal columns on tablets and desktop, alternating
// left and right, and stack in one on phones. A change in Customize home
// shows here at once and is saved to the member's account.

const WIDE = "(min-width: 48rem)";

/** Whether the screen is a tablet or wider. The server draws the wide layout. */
function useWide() {
  return useSyncExternalStore(
    (onChange) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener("change", onChange);
      return () => query.removeEventListener("change", onChange);
    },
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}

/** What a stored change is: the order, and which blocks are hidden. */
const toValue = (blocks: HomeBlock[]) => ({
  order: blocks.map((b) => b.id),
  hidden: blocks.filter((b) => !b.shown).map((b) => b.id),
});

const keyOf = (blocks: HomeBlock[]) => JSON.stringify(blocks);

export function HomeBlocks({
  blocks: fromServer,
  startingOrder,
  slots,
  term,
  above,
  customizable,
}: {
  /** The member's blocks, in their order. */
  blocks: HomeBlock[];
  /** The blocks the member can have, in the starting order. */
  startingOrder: HomeBlock[];
  /** Each shown block's content; one that isn't here yet is loading. */
  slots: Partial<Record<HomeBlockId, ReactNode>>;
  term: ReactNode;
  /** What sits above the blocks, across both columns. */
  above?: ReactNode;
  customizable: boolean;
}) {
  const router = useRouter();
  const [blocks, setBlocks] = useState(fromServer);
  const [seen, setSeen] = useState(keyOf(fromServer));
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  // A change that didn't save says so in the dialog while it's open, and in a
  // toast once it has closed.
  const [failed, setFailed] = useState<string>();
  const isOpen = useRef(false);
  const openDialog = (now: boolean) => {
    isOpen.current = now;
    setOpen(now);
    if (!now) setFailed(undefined);
  };
  const wide = useWide();
  const columns = useHomeColumns();
  // Saves go one after another, so the last change is the one that's kept.
  const queue = useRef(Promise.resolve());
  const waiting = useRef(0);
  const saved = useRef(fromServer);

  // The page loaded again with other blocks (after a save, or a switch). One
  // that was already on its way when the member made another change shows the
  // blocks as they were before it, so it is not shown over that change.
  if (keyOf(fromServer) !== seen) {
    setSeen(keyOf(fromServer));
    if (!saving) setBlocks(fromServer);
  }
  // What the server has is what a failed change goes back to.
  useEffect(() => {
    saved.current = fromServer;
  }, [fromServer]);

  function save(next: HomeBlock[], change: string) {
    setBlocks(next);
    setFailed(undefined);
    setSaving(true);
    waiting.current += 1;
    queue.current = queue.current.then(async () => {
      const didNotSave = (message: string) => {
        setBlocks(saved.current);
        if (isOpen.current) setFailed(message);
        else toast.error(message);
      };
      try {
        const result = await within15s(saveHomeBlocks(toValue(next)));
        if (result.ok) saved.current = next;
        else didNotSave(`Couldn't ${change}. Try again.`);
      } catch (error) {
        didNotSave(
          noAnswer(error)
            ? `Couldn't ${change}. Check your connection and try again.`
            : `Couldn't ${change}. Try again.`,
        );
      } finally {
        waiting.current -= 1;
        // Once the last change is saved, load the blocks it now shows.
        if (waiting.current === 0) {
          setSaving(false);
          startTransition(() => router.refresh());
        }
      }
    });
  }

  const items = blocks
    .filter((b) => b.shown)
    .map((b) => ({
      id: b.id,
      node: slots[b.id] ?? <BlockLoading title={b.name} />,
    }));

  const customize = customizable && (
    <>
      <button
        type="button"
        aria-label="Customize home"
        onClick={() => openDialog(true)}
        className={buttonClass("default", "icon", "md:hidden")}
      >
        <LayoutGrid aria-hidden />
      </button>
      <button
        type="button"
        onClick={() => openDialog(true)}
        className={buttonClass("default", "control", "max-md:hidden")}
      >
        <LayoutGrid aria-hidden />
        Customize
      </button>
      <CustomizeHome
        open={open}
        onOpenChange={openDialog}
        blocks={blocks}
        onPreview={setBlocks}
        onSave={save}
        onReset={() => save(startingOrder, "reset to the starting order")}
        failed={failed}
      />
    </>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex min-h-10 items-center justify-between gap-2">
        <p className={cn("text-fg-muted", TYPE.small)}>{term}</p>
        {customize}
      </div>
      {above}
      {wide && columns ? (
        <Columns items={items} />
      ) : (
        <div className="flex flex-col gap-4">
          {items.map(({ id, node }) => (
            <div key={id}>{node}</div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Two equal columns: the 1st, 3rd and 5th block on the left, the 2nd, 4th and
 * 6th on the right, each column as tall as its own blocks. Drawn on the
 * server too, where the screen's width isn't known; there a phone shows the
 * columns dissolved and each block in its place by `order`, until the page
 * loads and it switches to one plain list.
 */
function Columns({ items }: { items: { id: string; node: ReactNode }[] }) {
  const column = "contents md:flex md:flex-col md:gap-4 lg:gap-6";
  const side = (parity: number) =>
    items.map(({ id, node }, order) =>
      order % 2 === parity ? (
        <div key={id} style={{ order }}>
          {node}
        </div>
      ) : null,
    );
  return (
    <div className="flex flex-col gap-4 md:grid md:grid-cols-2 md:items-start md:gap-4 lg:gap-6">
      <div className={column}>{side(0)}</div>
      <div className={column}>{side(1)}</div>
    </div>
  );
}
