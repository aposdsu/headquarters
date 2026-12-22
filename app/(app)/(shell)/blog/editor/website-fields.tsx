"use client";

import { Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import {
  META_DESCRIPTION_MAX,
  metaDescriptionOf,
  SLUG_MAX,
  slugFrom,
  type BlogFields,
} from "@/lib/blog";
import { PHOTO_ACCEPT } from "@/lib/open-photo";
import { cn } from "@/lib/utils";
import { CoverThumb } from "../post-parts";
import { useImageCrop } from "./use-image-crop";

/** What the chapter website uses of a public post. Each follows its default until it's changed. */
export function WebsiteFields({
  at,
  postId,
  fields,
  images,
  address,
  liveSlug,
  errors,
  onChange,
  onImage,
}: {
  /** A field's id in this editor. */
  at: (field: string) => string;
  postId: string;
  fields: BlogFields;
  images: Record<string, string>;
  /** What comes before a post's address on the website. */
  address: string;
  /** The published post's own address, its default from then on. */
  liveSlug: string | null;
  errors: Record<string, string>;
  onChange: (change: Partial<BlogFields>) => void;
  /** An image was stored: a link that shows it here. */
  onImage: (fileId: string, url: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  // A field that was just emptied stays empty until it's left; then its
  // default is back.
  const [emptied, setEmptied] = useState<"slug" | "metaDescription">();
  const type = (field: "slug" | "metaDescription", text: string) => {
    setEmptied(text ? undefined : field);
    onChange({ [field]: text || null });
  };
  const crop = useImageCrop({
    postId,
    inputId: at("sharing-image"),
    onSaved: ({ fileId, url }) => {
      onImage(fileId, url);
      onChange({ sharingImageFileId: fileId });
    },
  });
  const description =
    emptied === "metaDescription"
      ? ""
      : (fields.metaDescription ?? metaDescriptionOf(fields));
  const own = fields.sharingImageFileId;
  const shown = own ?? fields.coverFileId;
  const [name, detail] = own
    ? // Placeholder copy, not yet worded by the designer.
      ["Its own image", "Used in place of the cover"]
    : shown
      ? ["The cover", "Uses the cover until you replace it"]
      : ["No image yet", "Add a cover, or replace this"];

  return (
    <fieldset className="min-w-0 rounded-md border border-border-default p-4 pt-2">
      <legend className={cn("px-1", TYPE.sectionTitle)}>
        For the chapter website
      </legend>
      <div className="flex flex-col gap-4">
        <Field id={at("slug")} label="Address" error={errors.slug}>
          {(props) => (
            <div
              className={cn(
                fieldClass(errors.slug),
                "flex items-center focus-within:outline-2 focus-within:outline-[var(--focus-ring)]",
              )}
            >
              <span className="max-w-1/2 truncate text-fg-muted">
                {address}
              </span>
              <input
                {...props}
                value={
                  emptied === "slug"
                    ? ""
                    : (fields.slug ?? liveSlug ?? slugFrom(fields.title))
                }
                onChange={(e) => type("slug", e.target.value)}
                onBlur={() => setEmptied(undefined)}
                maxLength={SLUG_MAX}
                autoCapitalize="none"
                spellCheck={false}
                className="min-w-0 flex-1 bg-transparent outline-none"
              />
            </div>
          )}
        </Field>
        <Field
          id={at("meta")}
          label="Description for search and sharing"
          error={errors.metaDescription}
          aside={
            <span className={cn("text-fg-muted tabular-nums", TYPE.small)}>
              {description.length} / {META_DESCRIPTION_MAX}
            </span>
          }
        >
          {(props) => (
            <textarea
              {...props}
              rows={2}
              value={description}
              onChange={(e) => type("metaDescription", e.target.value)}
              onBlur={() => setEmptied(undefined)}
              maxLength={META_DESCRIPTION_MAX}
              className={cn(fieldClass(errors.metaDescription), "h-auto! py-2")}
            />
          )}
        </Field>
        <div>
          <p className="font-semibold">Sharing image</p>
          <input
            ref={input}
            id={at("sharing-image")}
            type="file"
            accept={PHOTO_ACCEPT}
            aria-label="Sharing image file"
            tabIndex={-1}
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void crop.choose(file);
            }}
          />
          <div className="mt-2 flex items-center gap-3 rounded-md border border-border-default px-4 py-3">
            <CoverThumb url={shown ? (images[shown] ?? null) : null} />
            <span className="min-w-0 flex-1">
              <span className={cn("block", TYPE.itemTitle)}>{name}</span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {detail}
              </span>
            </span>
            <Button size="small" onClick={() => input.current?.click()}>
              Replace
            </Button>
            {own && (
              <Button
                variant="invisible"
                size="icon"
                aria-label="Remove the sharing image"
                onClick={() => onChange({ sharingImageFileId: null })}
              >
                <Trash2 aria-hidden className="text-fg-muted" />
              </Button>
            )}
          </div>
          {errors.sharingImageFileId && (
            <FieldError id={`${at("sharing-image")}-error`}>
              {errors.sharingImageFileId}
            </FieldError>
          )}
        </div>
      </div>
      {crop.dialog}
    </fieldset>
  );
}
