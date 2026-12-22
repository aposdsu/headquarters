"use client";

import { LocateFixed, Scan, ZoomIn, ZoomOut } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import {
  CARD_WIDTH,
  classOrGone,
  type Drawing,
  type TreeIndex,
  type TreeNode,
} from "@/lib/family-tree";
import { cn } from "@/lib/utils";

// The Tree view's diagram: cards drawn as HTML over one SVG of lines, dragged
// and zoomed. Drag or two fingers pan; pinch, Ctrl or Command + scroll and the
// buttons zoom, from 25% to 200%.

/** Cards are all one height: 128px on phones and tablets, 120px on desktop. */
export const CARD_HEIGHT = { touch: 128, desktop: 120 };

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2;
const MARGIN = 16;
/** The details panel over the right side of the diagram. */
export const PANEL_WIDTH = 320;

type View = { x: number; y: number; zoom: number };

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/**
 * What a card says beyond what it shows: after "Alex Kim", its bigs, and
 * after the class, its littles. Read with the visible text, so the card is
 * named "Alex Kim, Fall 2025 PNM class, bigs Priya Raman and Hannah Park
 * (unofficial), 2 littles".
 */
function unseen(index: TreeIndex, id: string) {
  const bigs = index
    .bigsOf(id)
    .map(
      (l) =>
        `${index.people.get(l.bigId)!.name}${l.official ? "" : " (unofficial)"}`,
    );
  const littles = index.littlesOf(id).length;
  return [
    index.people.get(id)!.pnmClass ? " PNM class" : "",
    bigs.length === 1 ? `, big ${bigs[0]}` : "",
    bigs.length > 1
      ? `, bigs ${bigs.slice(0, -1).join(", ")} and ${bigs.at(-1)}`
      : "",
    littles > 0 ? `, ${littles} ${littles === 1 ? "little" : "littles"}` : "",
  ].join("");
}

export function Diagram({
  index,
  drawing,
  cardHeight,
  viewerId,
  chosen,
  onChoose,
  focusId,
  inset,
  className,
}: {
  index: TreeIndex;
  drawing: Drawing;
  cardHeight: number;
  viewerId: string;
  /** The chosen card's node key. */
  chosen: string | null;
  onChoose: (node: TreeNode) => void;
  /** Who it centres on. */
  focusId: string | null;
  /** What covers the right side (the details panel). */
  inset: number;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: MARGIN, y: MARGIN, zoom: 1 });
  const [current, setCurrent] = useState<string | null>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const dragged = useRef(false);

  const size = () => ({
    width: Math.max(0, (box.current?.clientWidth ?? 0) - inset),
    height: box.current?.clientHeight ?? 0,
  });

  /** Puts a card in the middle, at 100%. */
  const centre = (node: TreeNode | undefined) => {
    const { width, height } = size();
    setView(
      node
        ? {
            zoom: 1,
            x: width / 2 - node.x - CARD_WIDTH / 2,
            y: height / 2 - node.y - cardHeight / 2,
          }
        : {
            zoom: 1,
            x: Math.max(MARGIN, (width - drawing.width) / 2),
            y: MARGIN,
          },
    );
  };

  const fit = () => {
    const { width, height } = size();
    if (!drawing.width || !drawing.height) return;
    const zoom = Math.max(
      MIN_ZOOM,
      Math.min(
        1,
        (width - 2 * MARGIN) / drawing.width,
        (height - 2 * MARGIN) / drawing.height,
      ),
    );
    setView({
      zoom,
      x: (width - drawing.width * zoom) / 2,
      y: Math.max(MARGIN, (height - drawing.height * zoom) / 2),
    });
  };

  // Centres when who it's on, or what's drawn, changes; not on every save or
  // panel toggle, which would lose the member's place.
  const shape = `${focusId}/${drawing.nodes.map((n) => n.id).join()}`;
  const centred = useRef<string | null>(null);
  useLayoutEffect(() => {
    if (centred.current === shape || !box.current) return;
    centred.current = shape;
    centre(drawing.nodes.find((n) => n.id === focusId));
  });

  const zoomBy = (factor: number, at?: { x: number; y: number }) =>
    setView((v) => {
      const { width, height } = size();
      const px = at?.x ?? width / 2;
      const py = at?.y ?? height / 2;
      const zoom = clampZoom(v.zoom * factor);
      const k = zoom / v.zoom;
      return { zoom, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
    });

  // Not passive, so the page doesn't scroll or zoom underneath.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        zoomBy(Math.exp(-e.deltaY / 200), {
          x: e.clientX - r.left,
          y: e.clientY - r.top,
        });
      } else {
        setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
      }
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  });

  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    if (pointers.current.size === 0) dragged.current = false;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  function move(e: PointerEvent) {
    const from = pointers.current.get(e.pointerId);
    if (!from) return;
    const to = { x: e.clientX, y: e.clientY };
    const others = [...pointers.current].filter(([id]) => id !== e.pointerId);
    // A press that barely moves stays a click.
    if (
      !dragged.current &&
      !others.length &&
      Math.hypot(to.x - from.x, to.y - from.y) < 6
    ) {
      return;
    }
    dragged.current = true;
    box.current?.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, to);
    if (others.length) {
      const other = others[0][1];
      const before = Math.hypot(from.x - other.x, from.y - other.y);
      const after = Math.hypot(to.x - other.x, to.y - other.y);
      const r = box.current!.getBoundingClientRect();
      if (before > 0) {
        zoomBy(after / before, {
          x: (to.x + other.x) / 2 - r.left,
          y: (to.y + other.y) / 2 - r.top,
        });
      }
    } else {
      setView((v) => ({
        ...v,
        x: v.x + to.x - from.x,
        y: v.y + to.y - from.y,
      }));
    }
  }

  const up = (e: PointerEvent) => pointers.current.delete(e.pointerId);

  /** Pans just enough to show a card, then focuses it. */
  function reveal(node: TreeNode) {
    setCurrent(node.key);
    const { width, height } = size();
    setView((v) => {
      const left = v.x + node.x * v.zoom;
      const top = v.y + node.y * v.zoom;
      const w = CARD_WIDTH * v.zoom;
      const h = cardHeight * v.zoom;
      const shift = (start: number, len: number, max: number) =>
        start < MARGIN
          ? MARGIN - start
          : start + len > max - MARGIN
            ? max - MARGIN - start - len
            : 0;
      return {
        ...v,
        x: v.x + shift(left, w, width),
        y: v.y + shift(top, h, height),
      };
    });
    box.current
      ?.querySelector<HTMLElement>(`[data-node="${node.key}"]`)
      ?.focus({ preventScroll: true });
  }

  // Up to their big, Down to their first little, Left and Right beside them.
  function key(e: KeyboardEvent, node: TreeNode) {
    const beside = drawing.nodes
      .filter((n) => n.y === node.y)
      .sort((a, b) => a.x - b.x);
    const at = beside.findIndex((n) => n.key === node.key);
    const next = {
      ArrowUp: drawing.nodes.find((n) => n.key === node.parentKey),
      ArrowDown: drawing.nodes.find((n) => n.parentKey === node.key),
      ArrowLeft: beside[at - 1],
      ArrowRight: beside[at + 1],
    }[e.key];
    if (next) {
      e.preventDefault();
      reveal(next);
    }
  }

  // Tab comes in on the chosen person, or whoever it's centred on.
  const tabKey = (
    drawing.nodes.find((n) => n.key === (current ?? chosen)) ??
    drawing.nodes.find((n) => n.id === focusId) ??
    drawing.nodes[0]
  )?.key;
  const me = drawing.nodes.find((n) => n.id === viewerId);

  return (
    <div className={cn("relative overflow-hidden", className)}>
      <div
        ref={box}
        role="group"
        aria-label="Family tree diagram"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        // Focusing a card off screen would scroll the box under the drawing.
        onScroll={(e) => e.currentTarget.scrollTo(0, 0)}
        className="absolute inset-0 cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing"
      >
        <div
          className="absolute top-0 left-0 origin-top-left"
          style={{
            width: drawing.width,
            height: drawing.height,
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})`,
          }}
        >
          <svg
            aria-hidden
            width={drawing.width}
            height={drawing.height}
            className="absolute inset-0 overflow-visible fill-none stroke-border-default"
          >
            {drawing.solid.map((d) => (
              <path key={d} d={d} data-link="official" strokeWidth={1} />
            ))}
            {drawing.dotted.map((d) => (
              <path
                key={d}
                d={d}
                data-link="unofficial"
                strokeWidth={1}
                strokeDasharray="4 4"
              />
            ))}
          </svg>
          {drawing.labels.map((l) => (
            <p
              key={l.key}
              className={cn(
                "absolute whitespace-nowrap",
                l.kind === "family"
                  ? TYPE.sectionTitle
                  : "text-xs leading-4 font-semibold text-fg-muted",
              )}
              style={{ left: l.x, top: l.y }}
            >
              {l.text}
            </p>
          ))}
          {drawing.nodes.map((node) => {
            const person = index.people.get(node.id)!;
            const isMe = node.id === viewerId;
            return (
              <button
                key={node.key}
                type="button"
                data-node={node.key}
                data-member={node.id}
                tabIndex={node.key === tabKey ? 0 : -1}
                aria-pressed={node.key === chosen}
                onClick={() => {
                  if (dragged.current) return;
                  setCurrent(node.key);
                  onChoose(node);
                }}
                onKeyDown={(e) => key(e, node)}
                className={cn(
                  "absolute flex flex-col items-center justify-center gap-1.5 overflow-hidden rounded-md border border-border-default bg-canvas px-2 py-2.5 text-center hover:bg-control-hover",
                  node.key === chosen &&
                    "border-2 border-accent-emphasis px-[7px] py-[9px]",
                )}
                style={{
                  left: node.x,
                  top: node.y,
                  width: CARD_WIDTH,
                  height: cardHeight,
                }}
              >
                <MemberAvatar
                  initials={person.initials}
                  size={40}
                  photoUrl={person.photoUrl}
                />
                {/* No aria-label: the name is what's in the card, with what
                    it doesn't show at no size. */}
                <span
                  className={cn(
                    "line-clamp-2 shrink-0 text-xs leading-4 font-semibold break-words md:max-lg:text-sm md:max-lg:leading-5",
                    person.gone && "text-fg-muted",
                  )}
                >
                  {person.name}
                  <span className="text-[0px]">,</span>
                  {isMe && <span className="ml-1 text-link">You</span>}
                </span>
                <span className="text-xs leading-4 text-fg-muted empty:hidden">
                  {classOrGone(person)}
                  <span className="text-[0px]">{unseen(index, node.id)}</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <div
        className="absolute bottom-3 flex flex-col gap-1"
        style={{ right: 12 + inset }}
      >
        <Button
          size="icon"
          aria-label="Zoom in"
          title="Zoom in"
          onClick={() => zoomBy(1.25)}
        >
          <ZoomIn aria-hidden />
        </Button>
        <Button
          size="icon"
          aria-label="Zoom out"
          title="Zoom out"
          onClick={() => zoomBy(0.8)}
        >
          <ZoomOut aria-hidden />
        </Button>
        <Button
          size="icon"
          aria-label="Fit the family"
          title="Fit the family"
          onClick={fit}
        >
          <Scan aria-hidden />
        </Button>
        <Button
          size="icon"
          aria-label="Find me"
          title="Find me"
          disabled={!me}
          onClick={() => centre(me)}
        >
          <LocateFixed aria-hidden />
        </Button>
      </div>
    </div>
  );
}
