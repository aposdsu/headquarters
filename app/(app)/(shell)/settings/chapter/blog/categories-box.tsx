"use client";

import {
  ArrowDown,
  ArrowUp,
  Ellipsis,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { withUndo } from "@/components/ui/undo";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, fieldClass } from "@/components/ui/field";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { TABLET_UP, useHydrated, useMedia } from "@/lib/use-media";
import { cn, saved, within15s, failedText } from "@/lib/utils";
import type { getBlogSettings } from "@/server/blog/read";
import {
  addCategory,
  deleteCategory,
  moveCategory,
  renameCategory,
} from "./actions";

type Category = Awaited<ReturnType<typeof getBlogSettings>>["categories"][0];

const used = (posts: number) => `${posts} ${posts === 1 ? "post" : "posts"}`;

/** The blog's categories in the chapter's order. Each change saves on its own. */
export function CategoriesBox({ categories }: { categories: Category[] }) {
  const tabletUp = useMedia(TABLET_UP);
  // Until the scripts run both places of "Add category" are drawn, and the
  // styles show the one that fits.
  const hydrated = useHydrated();
  const [open, setOpen] = useState<
    { ask: "name"; category?: Category } | { ask: "delete"; category: Category }
  >();
  const [busy, setBusy] = useState(false);
  // What was just moved keeps keyboard focus once the page re-renders.
  const [focus, setFocus] = useState<string | null>(null);
  useEffect(() => {
    if (focus) document.getElementById(focus)?.focus();
  }, [focus, categories]);

  async function move({ id }: Category, direction: "up" | "down") {
    setBusy(true);
    if (await saved(moveCategory({ categoryId: id, direction }))) {
      setFocus(`more-${id}`);
      toast.success("Moved.");
    } else toast.error("Couldn't move the category. Try again.");
    setBusy(false);
  }

  async function undo({ name, sortOrder }: Category) {
    if (await saved(addCategory({ name, sortOrder }))) return;
    toast.error("Couldn't put the category back. Try again.");
  }

  async function remove(category: Category) {
    setBusy(true);
    if (await saved(deleteCategory({ categoryId: category.id }))) {
      // A category that posts used can't get them back, so only an empty one has Undo.
      if (category.posts) toast.success("Deleted.");
      else {
        toast(
          "Deleted.",
          withUndo(() => void undo(category)),
        );
      }
      setOpen(undefined);
    } else toast.error("Couldn't delete the category. Try again.");
    setBusy(false);
  }

  const add = (inHeader: boolean) => (
    <Button
      size={inHeader ? "small" : "control"}
      onClick={() => setOpen({ ask: "name" })}
      className={inHeader ? "ml-auto max-md:hidden" : "mt-3 w-full md:hidden"}
    >
      <Plus aria-hidden />
      Add category
    </Button>
  );
  return (
    <>
      <section
        aria-labelledby="blog-categories"
        className="@container overflow-hidden rounded-md border border-border-default"
      >
        <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2 @max-[16rem]:flex-wrap">
          <h3 id="blog-categories" className={TYPE.sectionTitle}>
            Categories
          </h3>
          <Counter>{categories.length}</Counter>
          {(!hydrated || tabletUp) && add(true)}
        </div>
        {categories.length === 0 && (
          <p className="px-4 py-3 text-fg-muted">No categories yet.</p>
        )}
        <ul>
          {categories.map((c, i) => (
            <li
              key={c.id}
              className="flex min-h-14 flex-wrap items-center gap-3 border-border-muted px-4 py-2 not-first:border-t"
            >
              <span className="min-w-20 flex-1">
                <span className={cn("block truncate", TYPE.itemTitle)}>
                  {c.name}
                </span>
                <span
                  className={cn("block text-fg-muted tabular-nums", TYPE.small)}
                >
                  {c.posts ? used(c.posts) : "No posts"}
                </span>
              </span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild disabled={busy}>
                  <Button
                    id={`more-${c.id}`}
                    variant="invisible"
                    size="icon"
                    aria-label={`More for ${c.name}`}
                    className="-mr-2"
                  >
                    <Ellipsis aria-hidden className="text-fg-muted" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  aria-labelledby={`more-${c.id}`}
                  align="end"
                  className="min-w-48"
                >
                  <DropdownMenuItem
                    onSelect={() => setOpen({ ask: "name", category: c })}
                  >
                    <Pencil aria-hidden />
                    Rename…
                  </DropdownMenuItem>
                  {i > 0 && (
                    <DropdownMenuItem onSelect={() => void move(c, "up")}>
                      <ArrowUp aria-hidden />
                      Move up
                    </DropdownMenuItem>
                  )}
                  {i < categories.length - 1 && (
                    <DropdownMenuItem onSelect={() => void move(c, "down")}>
                      <ArrowDown aria-hidden />
                      Move down
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() =>
                      c.posts
                        ? setOpen({ ask: "delete", category: c })
                        : void remove(c)
                    }
                    className="text-danger-fg [&_svg]:text-danger-fg"
                  >
                    <Trash2 aria-hidden />
                    Delete…
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      </section>
      {(!hydrated || !tabletUp) && add(false)}
      {open?.ask === "name" && (
        <NameDialog
          category={open.category}
          onClose={() => setOpen(undefined)}
        />
      )}
      {open?.ask === "delete" && (
        <Dialog open onOpenChange={(o) => !o && !busy && setOpen(undefined)}>
          <DialogContent
            title={`Delete ${open.category.name}?`}
            description={`${used(open.category.posts)} ${open.category.posts === 1 ? "uses it. It keeps its" : "use it. They keep their"} other category, if ${open.category.posts === 1 ? "it has" : "they have"} one.`}
            footerWeight="equal"
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={busy}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  busy={busy}
                  onClick={() => void remove(open.category)}
                >
                  Delete category
                </Button>
              </>
            }
          />
        </Dialog>
      )}
    </>
  );
}

function NameDialog({
  category,
  onClose,
}: {
  /** The one to rename; a new one when left out. */
  category?: Category;
  onClose: () => void;
}) {
  const [name, setName] = useState(category?.name ?? "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const title = category ? "Rename category" : "Add category";

  async function save() {
    setBusy(true);
    try {
      const result = await within15s(
        category
          ? renameCategory({ categoryId: category.id, name })
          : addCategory({ name }),
      );
      if (result.ok) {
        toast.success(category ? "Renamed." : "Added.");
        onClose();
        return;
      }
      const problem =
        result.error === "invalid-input" && result.fieldErrors.name?.[0];
      if (!problem) throw new Error(result.error);
      setError(problem);
    } catch (error) {
      toast.error(failedText(error, "Couldn't save the category."));
    }
    setBusy(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent
        title={title}
        footer={
          <>
            <DialogClose asChild>
              <Button disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              type="submit"
              form="category-form"
              busy={busy}
            >
              {category ? "Save" : title}
            </Button>
          </>
        }
      >
        <form
          id="category-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void save();
          }}
        >
          <Field id="category-name" label="Name" error={error}>
            {(props) => (
              <input
                {...props}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(undefined);
                }}
                autoComplete="off"
                className={fieldClass(error)}
              />
            )}
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}
