"use client";

import {
  Bold,
  Heading,
  Image as ImageIcon,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  RemoveFormatting,
  Table,
  Underline,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import { toast } from "sonner";
import { useKeptControl } from "@/components/signed-out/use-kept-control";
import { Button } from "@/components/ui/button";
import { Field, fieldClass, fieldTap } from "@/components/ui/field";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import {
  htmlWithoutCards,
  useLinkCards,
  type ReadPreview,
} from "@/components/rich-text-link-cards";
import { RICH_TEXT } from "@/components/rich-text-style";
import {
  ChipTooltip,
  chipKeyDown,
  insertChip,
  keepChipsInLines,
  chipMouseDown,
  chipTypedText,
} from "@/components/rich-text-merge-tag";
import {
  addRow,
  cellAtSelection,
  isLastCell,
  TableMenu,
  useInTable,
} from "@/components/rich-text-table";
import { TYPE } from "@/components/ui/type";
import { CAPTION_MAX, sanitizeRichText } from "@/lib/rich-text";
import { withoutChips, withChips, type MergeTag } from "@/lib/merge-tags";
import { notAnImage } from "@/lib/prepare-upload";
import { cn } from "@/lib/utils";

// Rich-text editor: a toolbar over a text area the browser edits itself
// (contenteditable), so no editor package is needed. What it holds is HTML,
// sanitised again by the server before it's saved; pasted HTML is sanitised
// as it comes in. Images upload as files and sit in the text by id. A link
// pasted on its own gets a preview card (rich-text-link-cards.tsx).

// The toolbar's buttons, in groups.
const COMMANDS = [
  [
    { label: "Bold", icon: Bold },
    { label: "Italic", icon: Italic },
    { label: "Underline", icon: Underline },
  ],
  [
    { label: "Heading", icon: Heading },
    { label: "Bulleted list", icon: List },
    { label: "Numbered list", icon: ListOrdered },
  ],
  [
    { label: "Link", icon: LinkIcon },
    { label: "Image", icon: ImageIcon },
    { label: "Table", icon: Table },
  ],
  [{ label: "Clear formatting", icon: RemoveFormatting }],
] as const satisfies readonly (readonly {
  label: string;
  icon: LucideIcon;
}[])[];
type CommandName = (typeof COMMANDS)[number][number]["label"];

// The buttons the browser's own editing commands do alone.
const EXEC: Partial<Record<CommandName, string>> = {
  Bold: "bold",
  Italic: "italic",
  Underline: "underline",
  "Bulleted list": "insertUnorderedList",
  "Numbered list": "insertOrderedList",
};

/** Uploads an image and gives back its stored file's id, or a reason it couldn't. */
export type UploadImage = (
  file: File,
) => Promise<{ ok: true; fileId: string } | { ok: false; reason: string }>;

/** Where the cursor's line ends in the window, or the box's top with no text yet. */
function cursorBottom(box: HTMLElement): number {
  const start = box.getBoundingClientRect().top;
  const selection = getSelection();
  if (!selection?.rangeCount) return start;
  const range = selection.getRangeAt(0);
  const line = range.getBoundingClientRect();
  if (line.height) return line.bottom;
  // The cursor alone, or an empty line, can have no box: its paragraph does.
  const { startContainer: at, startOffset } = range;
  const paragraph =
    at instanceof Element ? at.childNodes[startOffset] : at.parentElement;
  return paragraph instanceof Element
    ? paragraph.getBoundingClientRect().top
    : start;
}

/**
 * Brings the whole box into view, or its top when it's taller than the room
 * between the bars, unless that would take the cursor's line out of view.
 */
function showWhole(box: HTMLElement) {
  box.scrollIntoView({ block: "nearest" });
  const page = getComputedStyle(document.documentElement);
  const top = parseFloat(page.scrollPaddingTop) || 0;
  const bottom =
    window.innerHeight - (parseFloat(page.scrollPaddingBottom) || 0);
  const at = box.getBoundingClientRect();
  if (at.top >= top - 1) return;
  if (cursorBottom(box) + (top - at.top) <= bottom) {
    box.scrollIntoView({ block: "start" });
  }
}

export function RichTextEditor({
  id,
  describedBy,
  error,
  label,
  initialHtml,
  onChange,
  placeholder,
  uploadImage,
  describeImages = false,
  readPreview,
  insert,
  tall = false,
}: {
  /**
   * A merge tag the app fills in, shown as a chip, with a last toolbar group
   * whose one button puts the chip at the cursor.
   */
  insert?: MergeTag & { icon: LucideIcon };
  /** 10 lines to start (8 on phones), growing to 20: for a whole letter. */
  tall?: boolean;
  id: string;
  /** The id of its error, and the error. */
  describedBy?: string;
  error?: string;
  label: string;
  /** The HTML it opens with; the editor keeps its own copy after that. */
  initialHtml: string;
  onChange: (html: string) => void;
  placeholder?: string;
  uploadImage: UploadImage;
  /**
   * After an image is chosen, asks for its description (required, its alt
   * text) and a caption (optional, shown under it).
   */
  describeImages?: boolean;
  /** Reads a pasted link's preview; without it, pasted links get no card. */
  readPreview?: ReadPreview;
}) {
  const box = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const saved = useRef<Range | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const imageButton = useRef<HTMLButtonElement>(null);
  const [linking, setLinking] = useState(false);
  const [describing, setDescribing] = useState<File | null>(null);
  const [address, setAddress] = useState("");
  const [empty, setEmpty] = useState(!initialHtml);
  const [inTable, holdTable] = useInTable(area);
  const chipped = (html: string) => (insert ? withChips(html, insert) : html);

  // The saved HTML, with each chip back to its merge tag.
  const savedHtml = () => {
    const html = area.current ? htmlWithoutCards(area.current) : "";
    return insert ? withoutChips(html, insert) : html;
  };
  const changed = () => {
    const html = savedHtml();
    setEmpty(
      !area.current?.textContent?.trim() && !/<(img|table)\b/.test(html),
    );
    onChange(html);
  };
  const links = useLinkCards(area, readPreview, changed);
  useKeptControl(area, {
    label,
    get: savedHtml,
    set: (kept) => {
      if (!area.current) return;
      area.current.innerHTML = chipped(sanitizeRichText(String(kept)));
      links.open();
      changed();
    },
  });

  useEffect(() => {
    if (!area.current) return;
    area.current.innerHTML = chipped(initialHtml);
    // New lines are paragraphs, as the saved HTML has them.
    document.execCommand("defaultParagraphSeparator", false, "p");
    links.open();
    // Only once: the editor owns its text after it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Toolbar buttons work on the text area's selection; with none yet, the
  // caret goes to the end first.
  const inArea = () => {
    const el = area.current!;
    const selection = window.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    if (!range || !el.contains(range.commonAncestorContainer)) {
      el.focus();
      const end = document.createRange();
      end.selectNodeContents(el);
      end.collapse(false);
      selection?.removeAllRanges();
      selection?.addRange(end);
    }
  };
  const exec = (command: string, value?: string) => {
    inArea();
    document.execCommand(command, false, value);
    changed();
  };

  // A field that opens takes the focus, so the cursor's place is kept.
  const keepPlace = () => {
    inArea();
    const selection = window.getSelection();
    saved.current = selection?.rangeCount
      ? selection.getRangeAt(0).cloneRange()
      : null;
  };
  const backToPlace = () => {
    area.current?.focus();
    const selection = window.getSelection();
    if (saved.current) {
      selection?.removeAllRanges();
      selection?.addRange(saved.current);
    }
    return selection;
  };

  const openLink = () => {
    keepPlace();
    setAddress("");
    setLinking(true);
  };
  const addLink = () => {
    const typed = address.trim();
    if (!typed) return;
    const href = /^(https?:|mailto:)/i.test(typed) ? typed : `https://${typed}`;
    const selection = backToPlace();
    if (selection?.isCollapsed && selection.rangeCount) {
      // With nothing selected, the address itself becomes the link's words:
      // type it as text, then select what was typed.
      document.execCommand("insertText", false, typed);
      const range = selection.getRangeAt(0);
      range.setStart(range.endContainer, range.endOffset - typed.length);
      selection.removeAllRanges();
      selection.addRange(range);
    }
    document.execCommand("createLink", false, href);
    selection?.collapseToEnd();
    setLinking(false);
    changed();
  };

  /** Whether it went in. */
  const addImage = async (file: File, words?: ImageWords) => {
    const result = await uploadImage(file);
    if (!result.ok) {
      toast.error(result.reason);
      return false;
    }
    if (words) backToPlace();
    const preview = URL.createObjectURL(file);
    exec(
      "insertHTML",
      `<img data-file-id="${result.fileId}" src="${preview}" alt="">`,
    );
    // The typed words are set on the image itself, so they're never read as HTML.
    const image = area.current?.querySelector<HTMLImageElement>(
      `img[data-file-id="${result.fileId}"]`,
    );
    if (image && words) {
      image.alt = words.description;
      if (words.caption) image.dataset.caption = words.caption;
      changed();
    }
    return true;
  };

  const run = (command: CommandName) => {
    switch (command) {
      case "Heading":
        return exec(
          "formatBlock",
          document.queryCommandValue("formatBlock") === "h3" ? "p" : "h3",
        );
      case "Link":
        return openLink();
      case "Image":
        return picker.current?.click();
      case "Table":
        return exec(
          "insertHTML",
          "<table><thead><tr><th><br></th><th><br></th></tr></thead><tbody><tr><td><br></td><td><br></td></tr></tbody></table><p><br></p>",
        );
      case "Clear formatting":
        exec("removeFormat");
        exec("unlink");
        return exec("formatBlock", "p");
      default:
        return exec(EXEC[command]!);
    }
  };

  // Arrow keys move between the toolbar's buttons (one tab stop).
  const moveInToolbar = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const buttons = [
      ...e.currentTarget.querySelectorAll<HTMLButtonElement>("button"),
    ];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? buttons.length - 1
          : (at + (e.key === "ArrowRight" ? 1 : -1) + buttons.length) %
            buttons.length;
    e.preventDefault();
    buttons.forEach((b, i) => (b.tabIndex = i === next ? 0 : -1));
    buttons[next]?.focus();
  };

  return (
    <>
      <div
        ref={box}
        className={cn(
          fieldClass(),
          "h-auto px-0 has-[[role=textbox]:focus]:border-[var(--focus-ring)] has-[[role=textbox]:focus]:outline-2 has-[[role=textbox]:focus]:outline-[var(--focus-ring)] md:h-auto lg:h-auto",
        )}
      >
        <div
          role="toolbar"
          aria-label={`${label} formatting`}
          aria-controls={id}
          onKeyDown={moveInToolbar}
          className="flex items-center gap-0.5 overflow-x-auto rounded-t-md border-b border-border-muted bg-canvas-subtle p-1"
        >
          {COMMANDS.map((group, g) => (
            <div key={g} className="flex items-center gap-0.5">
              {g > 0 && (
                <span
                  aria-hidden
                  className="mx-1 h-5 w-px shrink-0 bg-border-default"
                />
              )}
              {group.map((c) => {
                // One tab stop: the first button.
                const tabIndex = c.label === "Bold" ? 0 : -1;
                // In a table, the button changes it instead of adding one.
                if (c.label === "Table" && inTable) {
                  return (
                    <TableMenu
                      key={c.label}
                      area={area}
                      onChange={changed}
                      onOpenChange={holdTable}
                    />
                  );
                }
                return (
                  <Tooltip key={c.label} label={c.label}>
                    <Button
                      variant="invisible"
                      size="icon"
                      aria-label={c.label}
                      tabIndex={tabIndex}
                      // Keeps the text area's selection.
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => run(c.label)}
                      ref={c.label === "Image" ? imageButton : undefined}
                    >
                      <c.icon aria-hidden />
                    </Button>
                  </Tooltip>
                );
              })}
            </div>
          ))}
          {insert && (
            <div className="flex items-center gap-0.5">
              <span
                aria-hidden
                className="mx-1 h-5 w-px shrink-0 bg-border-default"
              />
              {/* Its words say what it does, so it has no tooltip. */}
              <Button
                variant="invisible"
                size="icon"
                tabIndex={-1}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  inArea();
                  insertChip(area.current!, insert);
                  changed();
                }}
                className="w-auto px-2 md:w-auto lg:w-auto"
              >
                <insert.icon aria-hidden />
                {insert.button}
              </Button>
            </div>
          )}
        </div>
        {linking && (
          <div className="flex items-center gap-2 border-b border-border-muted p-2">
            <label className={cn(fieldTap, "min-w-0 flex-1")}>
              <input
                aria-label="Link address"
                type="url"
                autoFocus
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addLink();
                  }
                  if (e.key === "Escape") setLinking(false);
                }}
                placeholder="https://"
                className={fieldClass()}
              />
            </label>
            <Button onClick={addLink}>Add link</Button>
          </div>
        )}
        <div className="relative">
          {empty && placeholder && (
            <p
              aria-hidden
              className="pointer-events-none absolute top-2 left-3 text-fg-muted"
            >
              {placeholder}
            </p>
          )}
          <div
            ref={area}
            id={id}
            role="textbox"
            aria-label={label}
            aria-invalid={error ? true : undefined}
            aria-describedby={describedBy}
            aria-multiline
            contentEditable
            suppressContentEditableWarning
            onInput={() => {
              // A typed or pasted merge tag becomes a chip. Chrome ignores an
              // edit made while a paste is still being handled, so it's made
              // just after.
              const el = area.current;
              if (insert && el) {
                queueMicrotask(() => {
                  keepChipsInLines(el);
                  if (chipTypedText(el, insert)) changed();
                });
              }
              links.interrupted();
              links.place();
              changed();
            }}
            onMouseDown={(e) => {
              if (insert && chipMouseDown(e)) return;
              links.interrupted();
            }}
            onKeyUp={(e) => {
              links.keyUp(e);
              // The browser scrolls only the cursor's line into view, so the
              // rest of the box, and its focus ring, could stay behind the bars
              // at the top and bottom.
              if (e.key === "Tab" && box.current) showWhole(box.current);
            }}
            onKeyDown={(e) => {
              if (links.keyDown(e)) return;
              if (insert && chipKeyDown(e)) return;
              // Tab in a table's last cell adds a row and moves into it.
              if (e.key === "Tab" && !e.shiftKey && area.current) {
                const cell = cellAtSelection(area.current);
                if (cell && isLastCell(cell)) {
                  e.preventDefault();
                  const first = addRow(cell);
                  const range = document.createRange();
                  range.selectNodeContents(first);
                  range.collapse(true);
                  const selection = window.getSelection();
                  selection?.removeAllRanges();
                  selection?.addRange(range);
                  changed();
                  return;
                }
              }
              if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
                e.preventDefault();
                openLink();
              }
            }}
            onPaste={(e) => {
              if (links.paste(e)) return;
              const html = e.clipboardData.getData("text/html");
              if (!html) return;
              e.preventDefault();
              // A chip copied from the editor stays a chip.
              document.execCommand(
                "insertHTML",
                false,
                chipped(
                  sanitizeRichText(insert ? withoutChips(html, insert) : html),
                ),
              );
              if (insert && area.current) keepChipsInLines(area.current);
              changed();
            }}
            className={cn(
              "overflow-y-auto px-3 py-2 outline-none!",
              tall
                ? "max-h-[calc(20lh+16px)] min-h-[calc(8lh+16px)] md:min-h-[calc(10lh+16px)]"
                : "max-h-[calc(16lh+16px)] min-h-[calc(5lh+16px)]",
              RICH_TEXT,
            )}
          />
          {insert && <ChipTooltip area={area} explains={insert.explains} />}
        </div>
        <input
          ref={picker}
          type="file"
          accept="image/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            if (!describeImages) return void addImage(file);
            keepPlace();
            // Before the member writes words for a file that can't be used.
            void notAnImage(file).then((reason) =>
              reason ? toast.error(reason) : setDescribing(file),
            );
          }}
        />
        {describing && (
          <ImageWordsPopover
            button={imageButton}
            onAdd={async (words) => {
              if (await addImage(describing, words)) setDescribing(null);
            }}
            onClose={() => setDescribing(null)}
          />
        )}
      </div>
      {links.portals}
      {links.overLimit && (
        <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
          Only the first 3 links get a preview.
        </p>
      )}
    </>
  );
}

type ImageWords = { description: string; caption: string };

/** Asks for a chosen image's description and caption, under the Image button. */
function ImageWordsPopover({
  button,
  onAdd,
  onClose,
}: {
  button: RefObject<HTMLButtonElement | null>;
  onAdd: (words: ImageWords) => Promise<void>;
  onClose: () => void;
}) {
  const [description, setDescription] = useState("");
  const [caption, setCaption] = useState("");
  const [error, setError] = useState<string>();
  const [adding, setAdding] = useState(false);
  const add = async () => {
    if (!description.trim()) {
      setError("Describe the image for members who use a screen reader.");
      return;
    }
    setAdding(true);
    await onAdd({ description: description.trim(), caption: caption.trim() });
    setAdding(false);
  };
  // Enter adds the image. The editor sits in a form, so there's no form here.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (!adding) void add();
  };
  return (
    <Popover open onOpenChange={(open) => !open && !adding && onClose()}>
      <PopoverAnchor virtualRef={button as RefObject<HTMLButtonElement>} />
      <PopoverContent
        align="start"
        className="flex w-[360px] max-w-[calc(100vw-32px)] flex-col gap-4"
      >
        <Field
          id="image-description"
          label="Image description"
          hint="For members who use a screen reader."
          error={error}
        >
          {(props) => (
            <input
              {...props}
              value={description}
              maxLength={200}
              onChange={(e) => {
                setDescription(e.target.value);
                setError(undefined);
              }}
              onKeyDown={onKeyDown}
              className={fieldClass(error)}
            />
          )}
        </Field>
        <Field id="image-caption" label="Caption" optional>
          {(props) => (
            <input
              {...props}
              value={caption}
              maxLength={CAPTION_MAX}
              onChange={(e) => setCaption(e.target.value)}
              onKeyDown={onKeyDown}
              className={fieldClass()}
            />
          )}
        </Field>
        <Button
          variant="primary"
          busy={adding}
          onClick={() => void add()}
          className="self-start"
        >
          Add image
        </Button>
      </PopoverContent>
    </Popover>
  );
}
