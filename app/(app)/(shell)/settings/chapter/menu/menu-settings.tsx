"use client";

import {
  ArrowDown,
  ArrowUp,
  CircleAlert,
  Ellipsis,
  ExternalLink,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { ICONS } from "@/app/(app)/_shell/nav";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";
import { cn, failedText, within15s } from "@/lib/utils";
import { saidKeptFirst } from "@/lib/kept-first";
import type { MenuLink, MenuPage, MenuPageGroup } from "@/server/menu";
import {
  addLink,
  editLink,
  moveLink,
  movePage,
  removeLink,
  setPageShown,
} from "../../actions";

// Settings › Chapter › Menu: one box per group, where pages show, hide and move
// within the group, then the chapter's links. Each change saves on its own;
// the Server Actions refresh the page, so the menu beside it changes at once.

type Result = { ok: true } | { ok: false; error: string };

const small =
  "text-[0.8125rem] leading-4.5 md:text-sm md:leading-5 lg:text-xs lg:leading-4.5";
const itemTitle =
  "text-[0.9375rem] leading-5 font-semibold md:leading-5.5 lg:text-sm lg:leading-5";

/** Runs a change, then says so in a toast; errors get the `failed` sentence. */
async function change(
  send: () => Promise<Result>,
  done: string,
  failed: string,
) {
  try {
    const result = await within15s(send());
    if (!result.ok) throw new Error(result.error);
    toast.success(done);
    return true;
  } catch (error) {
    toast.error(failedText(error, failed));
    return false;
  }
}

export function MenuSettingsView({
  groups,
  links,
}: {
  groups: MenuPageGroup[];
  links: MenuLink[];
}) {
  // What was just moved keeps keyboard focus once the page re-renders.
  const [focus, setFocus] = useState<string | null>(null);
  useEffect(() => {
    if (focus) document.getElementById(focus)?.focus();
  }, [focus, groups, links]);

  // The rest of Home's group, whether shown or not: four with Messages on.
  const others = groups[0]?.pages.length === 5 ? "four" : "three";

  return (
    <div className="flex flex-col gap-4 lg:gap-6">
      <p className={cn("text-fg-muted", small)}>
        {`Pages move and hide within their group. Home is always first; on phones it and the next ${others} of its group are the tabs at the bottom, and every page is in the menu.`}
      </p>
      {groups.map((group) => (
        <PageBox key={group.heading} group={group} onMoved={setFocus} />
      ))}
      <LinksBox links={links} onMoved={setFocus} />
    </div>
  );
}

function Box({
  title,
  count,
  aside,
  children,
}: {
  title: string;
  count: number;
  aside?: ReactNode;
  children: ReactNode;
}) {
  const id = `box-${title.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <section
      aria-labelledby={id}
      className="overflow-hidden rounded-md border border-border-default"
    >
      <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3">
        <h3 id={id} className="text-base leading-6 font-semibold">
          {title}
        </h3>
        <span className="min-w-5.5 rounded-full bg-counter-bg px-[7px] text-center text-xs leading-5 font-medium tabular-nums">
          {count}
        </span>
        {aside && <div className="ml-auto">{aside}</div>}
      </div>
      <ul>{children}</ul>
    </section>
  );
}

const row =
  "flex min-h-12 flex-wrap items-center gap-3 px-4 py-2 not-first:border-t";

function PageBox({
  group,
  onMoved,
}: {
  group: MenuPageGroup;
  onMoved: (id: string) => void;
}) {
  const { pages } = group;
  // Home can't be passed, so the page after it can't move up.
  const lowest = pages[0]?.first ? 1 : 0;
  return (
    <Box title={group.heading} count={pages.length}>
      {pages.map((page, i) => (
        <PageRow
          key={page.href}
          page={page}
          canMoveUp={!page.first && i > lowest}
          canMoveDown={!page.first && i < pages.length - 1}
          onMoved={onMoved}
        />
      ))}
    </Box>
  );
}

function PageRow({
  page,
  canMoveUp,
  canMoveDown,
  onMoved,
}: {
  page: MenuPage;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMoved: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const Icon = ICONS[page.icon];
  const menuId = `more-page-${page.href}`;
  const note = page.first
    ? "Always first"
    : page.alwaysShown
      ? "Always shown, to people with its permission"
      : page.phoneTab
        ? "Phone tab"
        : null;

  async function run(
    send: () => Promise<Result>,
    done: string,
    failed: string,
  ) {
    setBusy(true);
    await change(send, done, failed);
    setBusy(false);
  }
  const move = (direction: "up" | "down") =>
    void run(
      async () => {
        const result = await movePage({ href: page.href, direction });
        if (result.ok) onMoved(menuId);
        return result;
      },
      "Moved.",
      `Couldn't move ${page.label}.`,
    );

  return (
    <li className={cn(row, "border-border-muted")}>
      <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
      <div className="min-w-20 flex-1">
        <p className={itemTitle}>{page.label}</p>
        {note && <p className={cn("text-fg-muted", small)}>{note}</p>}
      </div>
      {!page.first && (
        <>
          <label className="flex items-center gap-2">
            <span className={cn("hidden text-fg-muted md:inline", small)}>
              Show
            </span>
            <Switch
              aria-label={`Show ${page.label}`}
              checked={page.shown}
              disabled={page.alwaysShown || busy}
              onCheckedChange={(shown) =>
                void run(
                  () => setPageShown({ href: page.href, shown }),
                  shown ? "Shown in the menu." : "Hidden from the menu.",
                  shown
                    ? `Couldn't show ${page.label}.`
                    : `Couldn't hide ${page.label}.`,
                )
              }
            />
          </label>
          <MoreMenu
            id={menuId}
            label={page.label}
            disabled={busy || (!canMoveUp && !canMoveDown)}
          >
            {canMoveUp && (
              <DropdownMenuItem onSelect={() => move("up")}>
                <ArrowUp aria-hidden />
                Move up
              </DropdownMenuItem>
            )}
            {canMoveDown && (
              <DropdownMenuItem onSelect={() => move("down")}>
                <ArrowDown aria-hidden />
                Move down
              </DropdownMenuItem>
            )}
          </MoreMenu>
        </>
      )}
    </li>
  );
}

function MoreMenu({
  id,
  label,
  disabled,
  children,
}: {
  id: string;
  label: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <Button
          id={id}
          variant="invisible"
          size="icon"
          aria-label={`More for ${label}`}
          className="-mr-2"
        >
          <Ellipsis aria-hidden className="text-fg-muted" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        aria-labelledby={id}
        align="end"
        className="min-w-48"
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function LinksBox({
  links,
  onMoved,
}: {
  links: MenuLink[];
  onMoved: (id: string) => void;
}) {
  const [editing, setEditing] = useState<MenuLink | "new" | null>(null);
  const [removing, setRemoving] = useState<MenuLink | null>(null);
  const add = (
    <Button size="small" onClick={() => setEditing("new")}>
      <Plus aria-hidden />
      Add link
    </Button>
  );
  return (
    <div>
      <Box
        title="Links"
        count={links.length}
        aside={<div className="hidden md:block">{add}</div>}
      >
        {links.length === 0 && (
          <li className={cn(row, "text-fg-muted")}>
            No links yet. Links show in every member&apos;s menu, under Links.
          </li>
        )}
        {links.map((link, i) => (
          <LinkRow
            key={link.id}
            link={link}
            first={i === 0}
            last={i === links.length - 1}
            onEdit={() => setEditing(link)}
            onRemove={() => setRemoving(link)}
            onMoved={onMoved}
          />
        ))}
      </Box>
      <Button
        className="mt-2 w-full md:hidden"
        onClick={() => setEditing("new")}
      >
        <Plus aria-hidden />
        Add link
      </Button>
      <LinkDialog
        editing={editing}
        onClose={() => setEditing(null)}
        onEdit={setEditing}
      />
      <RemoveDialog link={removing} onClose={() => setRemoving(null)} />
    </div>
  );
}

function LinkRow({
  link,
  first,
  last,
  onEdit,
  onRemove,
  onMoved,
}: {
  link: MenuLink;
  first: boolean;
  last: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onMoved: (id: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const menuId = `more-link-${link.id}`;
  const move = async (direction: "up" | "down") => {
    setBusy(true);
    await change(
      async () => {
        const result = await moveLink({ id: link.id, direction });
        if (result.ok) onMoved(menuId);
        return result;
      },
      "Moved.",
      `Couldn't move ${link.name}.`,
    );
    setBusy(false);
  };
  return (
    <li className={cn(row, "border-border-muted")}>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-avatar-bg">
        <ExternalLink aria-hidden className="size-4 text-fg-muted" />
      </span>
      <div className="min-w-0 flex-1">
        <p className={cn(itemTitle, "truncate")}>{link.name}</p>
        <p className={cn("truncate text-fg-muted", small)}>{link.url}</p>
      </div>
      <MoreMenu id={menuId} label={link.name} disabled={busy}>
        <DropdownMenuItem onSelect={onEdit}>
          <Pencil aria-hidden />
          Edit
        </DropdownMenuItem>
        {!first && (
          <DropdownMenuItem onSelect={() => void move("up")}>
            <ArrowUp aria-hidden />
            Move up
          </DropdownMenuItem>
        )}
        {!last && (
          <DropdownMenuItem onSelect={() => void move("down")}>
            <ArrowDown aria-hidden />
            Move down
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={onRemove}
          className="text-danger-fg [&_svg]:text-danger-fg"
        >
          <Trash2 aria-hidden />
          Remove…
        </DropdownMenuItem>
      </MoreMenu>
    </li>
  );
}

const field = (error?: string) =>
  cn(
    "h-9 w-full rounded-md border bg-canvas px-3 text-base leading-6 md:h-10 lg:h-8 lg:text-sm lg:leading-5",
    error ? "border-danger-fg" : "border-border-field",
  );

function Flash({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="mb-4 flex gap-2 rounded-md border border-danger-border bg-danger-muted px-4 py-3"
    >
      <CircleAlert
        aria-hidden
        className="mt-0.5 size-4 shrink-0 text-danger-fg"
      />
      {children}
    </div>
  );
}

function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className={cn("mt-1 flex gap-1 text-danger-fg", small)}>
      <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
      {children}
    </p>
  );
}

const ADDRESS = "Enter an address that starts with https:// or http://.";

/** "Add a link" or "Edit link": a sheet on phones, a dialog elsewhere. */
function LinkDialog({
  editing,
  onClose,
  onEdit,
}: {
  editing: MenuLink | "new" | null;
  onClose: () => void;
  onEdit: (link: MenuLink) => void;
}) {
  return (
    <Dialog open={editing !== null} onOpenChange={(open) => !open && onClose()}>
      {editing && (
        <LinkForm editing={editing} onClose={onClose} onEdit={onEdit} />
      )}
    </Dialog>
  );
}

function LinkForm({
  editing,
  onClose,
  onEdit,
}: {
  editing: MenuLink | "new";
  onClose: () => void;
  onEdit: (link: MenuLink) => void;
}) {
  const isNew = editing === "new";
  const [name, setName] = useState(isNew ? "" : editing.name);
  const [url, setUrl] = useState(isNew ? "" : editing.url);
  // A new id each time the form opens, so a double submit adds one link.
  const [id] = useState(() => (isNew ? crypto.randomUUID() : editing.id));
  const [errors, setErrors] = useState<{ name?: string; url?: string }>({});
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  function check() {
    const found: typeof errors = {};
    // Only the too-long name message has approved wording; the others are
    // placeholder copy, not yet worded by the designer.
    if (!name.trim()) found.name = "Enter the link's name.";
    else if (name.trim().length > 30) {
      found.name = "Keep the name to 30 characters or fewer.";
    }
    if (!/^https?:\/\/\S+$/i.test(url.trim())) found.url = ADDRESS;
    return found;
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = check();
    setErrors(found);
    setFailed(false);
    if (found.name || found.url) {
      document.getElementById(found.name ? "link-name" : "link-url")?.focus();
      return;
    }
    setSaving(true);
    try {
      const input = { id, name: name.trim(), url: url.trim() };
      const result = await within15s(isNew ? addLink(input) : editLink(input));
      if (result.ok) {
        const { id, name, url } = result.data;
        if (
          !saidKeptFirst(result, {
            label: "Edit",
            onClick: () => onEdit({ id, name, url }),
          })
        ) {
          toast.success(
            isNew ? "Link added. Members see it in their menu." : "Saved.",
          );
        }
        onClose();
      } else if (result.error === "invalid-input") {
        setErrors({
          name: result.fieldErrors.name?.[0],
          url: result.fieldErrors.url?.[0],
        });
      } else {
        setFailed(true);
      }
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <DialogContent
      title={isNew ? "Add a link" : "Edit link"}
      onInteractOutside={(e) => saving && e.preventDefault()}
      onEscapeKeyDown={(e) => saving && e.preventDefault()}
      footer={
        <>
          <DialogClose asChild>
            <Button disabled={saving}>Cancel</Button>
          </DialogClose>
          <Button
            type="submit"
            form="link-form"
            variant="primary"
            busy={saving}
          >
            {saving
              ? isNew
                ? "Adding…"
                : "Saving…"
              : isNew
                ? "Add link"
                : "Save link"}
          </Button>
        </>
      }
    >
      <form id="link-form" onSubmit={submit} noValidate>
        {failed && <Flash>Couldn&apos;t save the link. Try again.</Flash>}
        <div className="flex flex-col gap-4">
          <div>
            <label htmlFor="link-name" className="block font-semibold">
              Name
            </label>
            <p id="link-name-hint" className={cn("mt-1 text-fg-muted", small)}>
              As it shows in the menu, like Discord.
            </p>
            <input
              id="link-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={cn(
                "link-name-hint",
                errors.name && "link-name-error",
              )}
              className={cn(field(errors.name), "mt-2")}
            />
            {errors.name && (
              <FieldError id="link-name-error">{errors.name}</FieldError>
            )}
          </div>
          <div>
            <label htmlFor="link-url" className="block font-semibold">
              Address
            </label>
            <input
              id="link-url"
              type="url"
              inputMode="url"
              placeholder="https://"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              autoComplete="off"
              aria-invalid={errors.url ? true : undefined}
              aria-describedby={errors.url ? "link-url-error" : undefined}
              className={cn(field(errors.url), "mt-2")}
            />
            {errors.url && (
              <FieldError id="link-url-error">{errors.url}</FieldError>
            )}
          </div>
        </div>
      </form>
    </DialogContent>
  );
}

function RemoveDialog({
  link,
  onClose,
}: {
  link: MenuLink | null;
  onClose: () => void;
}) {
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open={link !== null} onOpenChange={(open) => !open && onClose()}>
      {link && (
        <DialogContent
          title={`Remove ${link.name} from the menu?`}
          description="Members stop seeing it in their menu."
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={saving}
                onClick={async () => {
                  setSaving(true);
                  const ok = await change(
                    () => removeLink({ id: link.id }),
                    "Link removed.",
                    `Couldn't remove ${link.name}.`,
                  );
                  setSaving(false);
                  if (ok) onClose();
                }}
              >
                {saving ? "Removing…" : "Remove link"}
              </Button>
            </>
          }
        />
      )}
    </Dialog>
  );
}
