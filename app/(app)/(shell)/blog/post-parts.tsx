import { ImageIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { FormerMemberAvatar, MemberAvatar } from "@/components/ui/avatar";
import { StatusLabel } from "@/components/ui/status-label";
import { cn } from "@/lib/utils";
import type { Author, Category } from "@/server/blog/read";
import type { Readers } from "@/lib/blog";

// Pieces the Blog's cards, rows and pages share.

export function AuthorAvatar({
  author,
  size,
}: {
  author: Author;
  size: 24 | 32;
}) {
  return author.id ? (
    <MemberAvatar
      initials={author.initials ?? ""}
      photoUrl={author.photoUrl}
      size={size}
    />
  ) : (
    <FormerMemberAvatar size={size} />
  );
}

/** The author's name, linked to their page. A former member has none. */
export function AuthorName({
  author,
  href = author.id && `/blog/authors/${author.id}`,
  className,
}: {
  author: Author;
  href?: string | null;
  className?: string;
}) {
  const look = cn("font-semibold text-fg-default", className);
  return author.id && href ? (
    <Link href={href} className={cn("hover:underline", look)}>
      {author.name}
    </Link>
  ) : (
    <span className={look}>{author.name}</span>
  );
}

export function ReadersLabel({ readers }: { readers: Readers }) {
  return readers === "public" ? (
    <StatusLabel variant="accent">Public</StatusLabel>
  ) : (
    <StatusLabel>Members only</StatusLabel>
  );
}

/** A status label that's a link, with a 44px tap area on touch screens. */
export function LabelLink({
  href,
  onClick,
  children,
}: {
  href: string;
  /** Handles the click in place of the link. */
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      onClick={
        onClick &&
        ((e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey) return;
          e.preventDefault();
          onClick();
        })
      }
      className="relative inline-flex rounded-full before:absolute before:top-1/2 before:left-1/2 before:h-11 before:w-full before:min-w-11 before:-translate-1/2 hover:bg-control-hover lg:before:hidden"
    >
      <StatusLabel>{children}</StatusLabel>
    </Link>
  );
}

export function CategoryLinks({
  categories,
  onChoose,
}: {
  categories: Category[];
  onChoose?: (id: string) => void;
}) {
  return categories.map((c) => (
    <LabelLink
      key={c.id}
      href={`/blog?category=${c.id}`}
      onClick={onChoose && (() => onChoose(c.id))}
    >
      {c.name}
    </LabelLink>
  ));
}

/** A cover's 72 × 40 picture in a row; an image icon until there's one. */
export function CoverThumb({ url }: { url: string | null }) {
  return (
    <span
      aria-hidden
      className="flex h-10 w-[72px] shrink-0 items-center justify-center overflow-hidden rounded-md bg-canvas-subtle text-fg-muted outline-1 -outline-offset-1 outline-border-muted"
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- a private file's link, which expires
        <img src={url} alt="" className="size-full object-cover" />
      ) : (
        <ImageIcon className="size-4" />
      )}
    </span>
  );
}
