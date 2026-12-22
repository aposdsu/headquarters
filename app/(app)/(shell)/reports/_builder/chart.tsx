"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { ChartContainer } from "@/components/ui/chart";
import { TOOLTIP_CLASS } from "@/components/ui/tooltip";
import { TYPE } from "@/components/ui/type";
import type { ReportRow } from "@/lib/report-builder";
import {
  chartName,
  periodLabel,
  perUnit,
  points,
  written,
  type ChartChoice,
  type Point,
} from "@/lib/report-chart";
import { cn } from "@/lib/utils";

// A report as a chart: one series, in one color. The same figures follow it
// as a table only screen readers see.

const LARGEST = 20;

type Tip = { at: number; x: number; y: number };

/**
 * The tooltip that follows the pointer or the arrow keys: each mark carries
 * its index in data-point, and the chart snaps to the nearest along one axis.
 */
function useTip(axis: "x" | "y") {
  const box = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);
  const marks = () =>
    [...(box.current?.querySelectorAll("[data-point]") ?? [])].map((mark) => {
      const r = mark.getBoundingClientRect();
      const o = box.current!.getBoundingClientRect();
      return {
        at: Number(mark.getAttribute("data-point")),
        // A bar's end, or a line's point.
        x: (axis === "x" ? r.left + r.width / 2 : r.right) - o.left,
        y: (axis === "x" ? r.top + r.height / 2 : r.top) - o.top,
      };
    });
  function follow(e: PointerEvent) {
    const o = box.current!.getBoundingClientRect();
    // A bar's top is 8px above its middle.
    const to = axis === "x" ? e.clientX - o.left : e.clientY - o.top - 8;
    const [near] = marks().sort(
      (a, b) => Math.abs(a[axis] - to) - Math.abs(b[axis] - to),
    );
    setTip(near ?? null);
  }
  return {
    box,
    tip,
    handlers: {
      onPointerMove: follow,
      onPointerDown: follow,
      // A finger lifting also leaves: a tap's tooltip stays until blur.
      onPointerLeave(e: PointerEvent) {
        if (e.pointerType === "mouse") setTip(null);
      },
      onBlur: () => setTip(null),
      onKeyDown(e: KeyboardEvent) {
        if (e.key === "Escape") return setTip(null);
        const step = ["ArrowRight", "ArrowDown"].includes(e.key)
          ? 1
          : ["ArrowLeft", "ArrowUp"].includes(e.key)
            ? -1
            : 0;
        if (!step) return;
        e.preventDefault();
        const all = marks();
        const now = all.findIndex((m) => m.at === tip?.at);
        setTip(all[Math.max(0, Math.min(all.length - 1, now + step))] ?? null);
      },
    },
  };
}

function TipBox({
  tip,
  point,
  choice,
}: {
  tip: Tip;
  point: Point;
  choice: ChartChoice;
}) {
  // Near the top it goes under the point, so it never covers the selects.
  const below = tip.y < 48;
  return (
    <div
      // Centered on the point, but kept 8px inside the report's box, whose
      // edges are 16px outside the chart's.
      ref={(el) => {
        if (!el) return;
        const half = el.offsetWidth / 2;
        const right = el.parentElement!.clientWidth + 8 - half;
        el.style.left = `${Math.max(half - 8, Math.min(right, tip.x))}px`;
      }}
      role="status"
      className={cn(
        TOOLTIP_CLASS,
        "pointer-events-none absolute -translate-x-1/2 text-center whitespace-nowrap tabular-nums",
        !below && "-translate-y-full",
      )}
      style={{ top: below ? tip.y + 8 : tip.y - 8 }}
    >
      <span className="block font-semibold">
        {written(choice.shows.key, point.value)}
      </span>
      {point.label}
    </div>
  );
}

type Drawn = { list: Point[]; choice: ChartChoice; name: string };

function Bars({ list, choice, name }: Drawn) {
  const { box, tip, handlers } = useTip("y");
  const shown = list.slice(0, LARGEST);
  const most = Math.max(...shown.map((p) => p.value), 0);
  return (
    <div className="p-4">
      <div ref={box} className="relative">
        <div
          role="img"
          aria-label={name}
          tabIndex={0}
          className="flex flex-col gap-1"
          {...handlers}
        >
          {shown.map((p, i) => (
            <div key={p.id} className={cn("flex h-7 items-center", TYPE.small)}>
              <span className="w-28 shrink-0 truncate pr-2 lg:w-40">
                {p.label}
              </span>
              {/* 64px past the longest bar holds its value. */}
              <span className="min-w-0 flex-1 pr-16">
                <span className="flex items-center">
                  <span
                    data-point={i}
                    className="h-4 shrink-0 rounded-r-[4px] bg-[var(--chart-1)]"
                    style={{ width: most ? `${(p.value / most) * 100}%` : 0 }}
                  />
                  <span className="-mr-16 w-16 shrink-0 pl-1.5 whitespace-nowrap tabular-nums">
                    {written(choice.shows.key, p.value)}
                  </span>
                </span>
              </span>
            </div>
          ))}
        </div>
        {tip && shown[tip.at] && (
          <TipBox tip={tip} point={shown[tip.at]!} choice={choice} />
        )}
      </div>
      {list.length > LARGEST && (
        <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
          Showing the {LARGEST} largest of {list.length.toLocaleString("en-US")}
          . The table has them all.
        </p>
      )}
    </div>
  );
}

function Trend({ list, choice, name }: Drawn) {
  const { box, tip, handlers } = useTip("x");
  const unit = perUnit(choice.shows.key);
  const data = list.map((p) => ({
    tick: p.tick ?? p.label,
    value: p.value / unit,
  }));
  const tick = (n: number) =>
    choice.shows.key === "hours"
      ? `${n.toLocaleString("en-US")}h`
      : unit === 100
        ? `$${n.toLocaleString("en-US")}`
        : n.toLocaleString("en-US");
  return (
    <div className="p-4">
      <div ref={box} className="relative">
        {tip && (
          <span
            aria-hidden
            className="pointer-events-none absolute top-0 bottom-6 w-px bg-border-field"
            style={{ left: tip.x }}
          />
        )}
        <div role="img" aria-label={name} tabIndex={0} {...handlers}>
          <ChartContainer className="h-60 lg:h-80">
            <LineChart
              data={data}
              accessibilityLayer={false}
              margin={{ top: 24, right: 16, bottom: 0, left: 0 }}
            >
              <CartesianGrid vertical={false} stroke="var(--border-muted)" />
              <XAxis
                dataKey="tick"
                axisLine={false}
                tickLine={false}
                tick={{ fill: "var(--fg-muted)" }}
                minTickGap={8}
                padding={{ left: 8, right: 8 }}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                tick={{ fill: "var(--fg-muted)" }}
                tickCount={5}
                allowDecimals={false}
                domain={[0, "auto"]}
                tickFormatter={tick}
                width="auto"
              />
              <Line
                dataKey="value"
                type="linear"
                stroke="var(--chart-1)"
                strokeWidth={2}
                strokeLinejoin="round"
                isAnimationActive={false}
                dot={({ cx, cy, index }) => (
                  <g key={index}>
                    {/* Where the tooltip snaps to. */}
                    <circle
                      cx={cx}
                      cy={cy}
                      r={0.5}
                      fill="none"
                      data-point={index}
                    />
                    {index === list.length - 1 && (
                      <>
                        <circle
                          cx={cx}
                          cy={cy}
                          r={4}
                          fill="var(--chart-1)"
                          stroke="var(--canvas)"
                          strokeWidth={2}
                        />
                        <text
                          x={cx}
                          y={(cy ?? 0) - 10}
                          textAnchor="end"
                          fill="var(--fg-default)"
                        >
                          {written(choice.shows.key, list[index]!.value)}
                        </text>
                      </>
                    )}
                  </g>
                )}
              />
            </LineChart>
          </ChartContainer>
        </div>
        {tip && list[tip.at] && (
          <TipBox tip={tip} point={list[tip.at]!} choice={choice} />
        )}
      </div>
    </div>
  );
}

export function ReportChart({
  rows,
  choice,
}: {
  rows: ReportRow[];
  choice: ChartChoice;
}) {
  const list = points(rows, choice);
  if (list.length === 0) {
    return (
      <p className={cn("p-4 text-fg-muted", TYPE.small)}>
        None of these rows has a date to chart.
      </p>
    );
  }
  const name = chartName(list, choice);
  const Drawing = choice.view === "bar" ? Bars : Trend;
  return (
    <>
      <Drawing list={list} choice={choice} name={name} />
      {/* On a div, because a table ignores the 1px width and widens the page. */}
      <div className="sr-only">
        <table>
          <caption>{name}</caption>
          <thead>
            <tr>
              <th scope="col">
                {choice.view === "bar"
                  ? choice.forEach.label
                  : periodLabel(choice.forEach, choice.by)}
              </th>
              <th scope="col">{choice.shows.label}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <tr key={p.id}>
                <th scope="row">{p.label}</th>
                <td>{written(choice.shows.key, p.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
