"use client";

import { format, parseISO } from "date-fns";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useId, type ComponentProps, type ReactNode } from "react";
import { AnnouncementBannerStrip } from "@/components/announcement-banner";
import {
  PopupBody,
  PopupCloseMark,
  PopupHeader,
} from "@/components/announcement-popup";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Field, fieldClass } from "@/components/ui/field";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select } from "@/components/ui/select";
import { QUARTER_HOURS, type TimeOption } from "@/components/ui/time-picker";
import { TYPE } from "@/components/ui/type";
import type { When, WindowState } from "@/lib/announcement-windows";
import {
  BANNER_TEXT_MAX,
  bannerLead,
  type BannerTone,
} from "@/lib/announcements";
import { cn } from "@/lib/utils";
import type { AnnouncementView } from "@/server/announcements";

// The announcement form's two optional sections, "Show a banner" and "Show a
// pop-up when members open HQ": each a disclosure row that turns the option
// on when it opens and off when it collapses, keeping what was typed until the
// form closes, with its fields and a live preview of what members see.

export type BannerState = {
  on: boolean;
  text: string;
  /** Until the poster edits it, the banner text follows the announcement's first line. */
  textTouched: boolean;
  tone: BannerTone;
  window: WindowState;
};

export type PopupState = {
  on: boolean;
  title: string;
  text: string;
  /** Until the poster edits it, the pop-up text follows the announcement's text. */
  textTouched: boolean;
  window: WindowState;
};

const TONES: {
  value: BannerTone;
  label: string;
  tone: "danger" | "attention" | "accent";
}[] = [
  { value: "urgent", label: "Urgent", tone: "danger" },
  { value: "warning", label: "Warning", tone: "attention" },
  { value: "notice", label: "Notice", tone: "accent" },
];

const firstLine = (text: string) => text.split("\n")[0]!.trim();

/** The banner text as it stands: what was typed, or else the announcement's first line. */
export const bannerTextOf = (state: BannerState, announcementText: string) =>
  state.textTouched ? state.text : firstLine(announcementText);

/** The pop-up text as it stands: what was typed, or else the announcement's text. */
export const popupTextOf = (state: PopupState, announcementText: string) =>
  state.textTouched ? state.text : announcementText;

/** The pop-up's text as it posts: left empty, it's the announcement's. */
export const popupShows = (state: PopupState, announcementText: string) =>
  state.textTouched && state.text.trim() ? state.text : announcementText;

/**
 * One optional section: a full-width disclosure row, one button with
 * aria-expanded, that turns the option on when it opens. Collapsed it reads
 * "Off" under its name; open it shows its fields inside the box.
 */
export function OptionalSection({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const panel = useId();
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="rounded-md border border-border-default">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={onToggle}
        className="flex min-h-11 w-full items-center gap-2 rounded-md px-3 py-1.5 text-left focus-inside hover:bg-control-hover lg:min-h-10"
      >
        <Chevron aria-hidden className="size-4 shrink-0 text-fg-muted" />
        <span className="min-w-0">
          <span className={cn("block", TYPE.itemTitle)}>{title}</span>
          {!open && (
            <span className={cn("block text-fg-muted", TYPE.small)}>Off</span>
          )}
        </span>
      </button>
      {open && (
        <div
          id={panel}
          className="flex flex-col gap-4 border-t border-border-muted p-4"
        >
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * A quarter-hour time, chosen from a list and never typed, so what's picked
 * is exactly when it happens.
 */
function QuarterHours({
  label,
  value,
  options,
  error,
  onChange,
  className,
}: {
  label: string;
  value: number | null;
  options: TimeOption[];
  error?: string;
  onChange: (minutes: number) => void;
  className?: string;
}) {
  return (
    <Select
      aria-label={label}
      value={value === null ? "" : String(value)}
      onChange={(minutes) => onChange(Number(minutes))}
      options={options.map((o) => ({
        value: String(o.minutes),
        label: o.label,
      }))}
      placeholder="Time"
      error={error}
      className={className}
    />
  );
}

/** "Show from" and "Until": each a date and a quarter-hour time. */
function Window({
  idBase,
  window,
  onChange,
  today,
  now,
  untilError,
}: {
  idBase: string;
  window: WindowState;
  onChange: (window: WindowState) => void;
  today: string;
  now: When;
  untilError?: string;
}) {
  // Today's past times are left out of the lists, except the quarter hour just
  // gone (where "Show from" starts) and a time already chosen, so the field
  // always shows what it holds.
  const fromTimes =
    window.from.date === now.date
      ? QUARTER_HOURS.filter(
          (o) =>
            o.minutes >= now.time - (now.time % 15) ||
            o.minutes === window.from.time,
        )
      : QUARTER_HOURS;
  const untilTimes =
    window.until?.date === now.date
      ? QUARTER_HOURS.filter(
          (o) => o.minutes > now.time || o.minutes === window.until?.time,
        )
      : QUARTER_HOURS;
  return (
    <div className="flex flex-col gap-4">
      <fieldset>
        <legend className="font-semibold">Show from</legend>
        <div className="mt-1 flex flex-col gap-2 md:flex-row md:flex-wrap">
          <DatePicker
            label="Show from"
            value={window.from.date}
            onChange={(date) =>
              onChange({ ...window, from: { ...window.from, date } })
            }
            today={today}
            className="md:min-w-29 md:flex-1 md:grow-9999"
          />
          <QuarterHours
            label="Show from time"
            value={window.from.time}
            options={fromTimes}
            onChange={(time) =>
              onChange({ ...window, from: { ...window.from, time } })
            }
            className="md:w-28 md:shrink-0 md:grow"
          />
        </div>
      </fieldset>
      <fieldset
        aria-describedby={untilError ? `${idBase}-until-error` : undefined}
      >
        <legend className="font-semibold">Until</legend>
        <div className="mt-1 flex flex-col gap-2 md:flex-row md:flex-wrap">
          <DatePicker
            label="Until"
            value={window.until?.date ?? ""}
            onChange={(date) =>
              onChange({
                ...window,
                until: { date, time: window.until?.time ?? 9 * 60 },
              })
            }
            today={today}
            className="md:min-w-29 md:flex-1 md:grow-9999"
          />
          <QuarterHours
            label="Until time"
            value={window.until?.time ?? null}
            options={untilTimes}
            error={untilError}
            onChange={(time) =>
              onChange({
                ...window,
                until: { date: window.until?.date ?? today, time },
              })
            }
            className="md:w-28 md:shrink-0 md:grow"
          />
        </div>
        {untilError && (
          <p
            id={`${idBase}-until-error`}
            className={cn("mt-1 text-danger-fg", TYPE.small)}
          >
            {untilError}
          </p>
        )}
      </fieldset>
    </div>
  );
}

/** The words of link cards and an image, for `Preview`'s `words`. */
export const pictureWords = ({
  cards,
  image,
}: Pick<AnnouncementView, "cards" | "image">) => [
  ...cards.map((c) => `Link: ${c.preview.title}, ${c.preview.site}`),
  image && `Image: ${image.description || "no description"}`,
];

/**
 * "Preview", under a section's fields: inert, so its controls do
 * nothing. A screen reader skips what's inert, so `words` says it instead.
 */
export function Preview({
  title = "Preview",
  name,
  words,
  children,
  className,
}: {
  title?: string;
  /** Tells apart two previews with the same heading on one page. */ name?: string; /** Every line the preview shows, in order; empty ones are left out. */
  words: (string | null | false)[];
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className="relative" role={name && "group"} aria-label={name}>
      {" "}
      <p className={cn("font-semibold text-fg-muted", TYPE.small)}>{title}</p>
      <div className="sr-only">
        {words.map((line, i) => line && <p key={i}>{line}</p>)}
      </div>
      <div
        // The preview's x, links and buttons do nothing.
        inert
        className={cn(
          "mt-2 overflow-hidden rounded-md bg-canvas-subtle",
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}

type Popup = ComponentProps<typeof PopupBody>["popup"];

/** A banner in its preview, in its tone's colors. */
export function BannerPreview({
  title,
  tone,
  poster,
  execBoard,
  text,
}: {
  title?: string;
  tone: BannerTone;
  poster: string;
  execBoard: boolean;
  text: string;
}) {
  const lead = bannerLead(poster, execBoard);
  return (
    <Preview
      title={title}
      name={title ? undefined : "Banner preview"}
      words={[`${lead.bold}${lead.rest} ${text}`]}
    >
      <AnnouncementBannerStrip
        className="mx-0 md:mx-0 lg:mx-0"
        tone={tone}
        poster={poster}
        execBoard={execBoard}
        text={text}
        onClose={() => {}}
      />
    </Preview>
  );
}

/** A pop-up in its preview. */
export function PopupPreview({
  title,
  popup,
}: {
  title?: string;
  popup: Popup;
}) {
  return (
    <Preview
      title={title}
      name={title ? undefined : "Pop-up preview"}
      words={[
        popup.title,
        `${popup.poster.name} · ${popup.postedOn} · ${popup.audienceLine}`,
        popup.execBoard && "Exec board",
        popup.text,
        ...pictureWords(popup),
      ]}
      className="flex justify-center p-4"
    >
      <PopupMiniature popup={popup} />
    </Preview>
  );
}

/** The pop-up as a small rendition of its window. */
function PopupMiniature({ popup }: { popup: Popup }) {
  return (
    <div className="w-80 max-w-full rounded-lg border border-border-default bg-canvas text-[0.9375rem] leading-5.5 shadow-overlay lg:text-sm lg:leading-5">
      <PopupHeader title="News from the chapter" close={<PopupCloseMark />} />
      <div className="px-4 pb-4">
        <PopupBody popup={popup} />
      </div>
      <div className="flex justify-end border-t border-border-default p-4">
        <Button>Close</Button>
      </div>
    </div>
  );
}

export function BannerSection({
  state,
  onChange,
  announcementText,
  poster,
  execBoard,
  today,
  now,
  error,
  textError,
}: {
  state: BannerState;
  onChange: (next: BannerState) => void;
  announcementText: string;
  poster: string;
  execBoard: boolean;
  today: string;
  now: When;
  /** The window's error, once the form has been tried. */
  error?: string;
  /** "Write the banner text." from the server, or the form. */
  textError?: string;
}) {
  const shownText = bannerTextOf(state, announcementText);
  const length = shownText.length;
  const tooLong = length > BANNER_TEXT_MAX;
  return (
    <>
      <Field
        id="banner-text"
        label="Banner text"
        aside={
          <span
            className={cn(
              "tabular-nums",
              tooLong ? "text-danger-fg" : "text-fg-muted",
              TYPE.small,
            )}
          >
            {length} / {BANNER_TEXT_MAX}
          </span>
        }
        error={
          tooLong
            ? "Keep the banner text to 120 characters or fewer."
            : (textError ?? undefined)
        }
      >
        {(props) => (
          <input
            {...props}
            value={shownText}
            onChange={(e) =>
              onChange({ ...state, text: e.target.value, textTouched: true })
            }
            className={cn(
              fieldClass(tooLong || textError ? "error" : undefined),
            )}
          />
        )}
      </Field>
      <div>
        <p className="font-semibold" id="banner-tone-label">
          Tone
        </p>
        <div className="mt-1">
          <SegmentedControl
            label="Tone"
            value={state.tone}
            options={TONES}
            onChange={(tone) => onChange({ ...state, tone })}
          />
        </div>
      </div>
      <Window
        idBase="banner"
        window={state.window}
        onChange={(window) => onChange({ ...state, window })}
        today={today}
        now={now}
        untilError={error}
      />
      <BannerPreview
        tone={state.tone}
        poster={poster}
        execBoard={execBoard}
        text={shownText || "Banner text"}
      />
    </>
  );
}

export function PopupSection({
  state,
  onChange,
  announcementText,
  poster,
  execBoard,
  audienceLine,
  today,
  postedOn = today,
  now,
  error,
  titleError,
}: {
  state: PopupState;
  onChange: (next: PopupState) => void;
  announcementText: string;
  poster: { name: string; initials: string };
  execBoard: boolean;
  audienceLine: string;
  today: string;
  /** The day it posts or posted, when that isn't today. */
  postedOn?: string;
  now: When;
  error?: string;
  titleError?: string;
}) {
  const shownText = popupTextOf(state, announcementText);
  return (
    <>
      <Field id="popup-title" label="Title" error={titleError}>
        {(props) => (
          <input
            {...props}
            value={state.title}
            maxLength={200}
            onChange={(e) => onChange({ ...state, title: e.target.value })}
            className={fieldClass(titleError)}
          />
        )}
      </Field>
      <Field id="popup-text" label="Text">
        {(props) => (
          <textarea
            {...props}
            value={shownText}
            rows={4}
            maxLength={5000}
            onChange={(e) =>
              onChange({ ...state, text: e.target.value, textTouched: true })
            }
            className={cn(fieldClass(), "h-auto py-2 md:h-auto lg:h-auto")}
          />
        )}
      </Field>
      <Window
        idBase="popup"
        window={state.window}
        onChange={(window) => onChange({ ...state, window })}
        today={today}
        now={now}
        untilError={error}
      />
      <PopupPreview
        popup={{
          title: state.title || "Pop-up title",
          text: popupShows(state, announcementText),
          poster: { ...poster, photoUrl: null },
          postedOn: format(parseISO(postedOn), "EEE, MMM d"),
          audienceLine,
          execBoard,
          image: null,
          cards: [],
        }}
      />
    </>
  );
}
