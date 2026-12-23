"use client";

import { ChevronDown, Ellipsis, History, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { withUndo } from "@/components/ui/undo";
import { RichTextEditor } from "@/components/rich-text-editor";
import { ScheduleDialog } from "@/components/schedule-dialog";
import { Button, buttonClass } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, fieldClass } from "@/components/ui/field";
import { FileUploadField } from "@/components/ui/file-upload-field";
import { Flash } from "@/components/ui/flash";
import { Select } from "@/components/ui/select";
import type { When } from "@/lib/announcement-windows";
import {
  COVER_DESCRIPTION_MAX,
  EXCERPT_MAX,
  TITLE_MAX,
  type BlogFields,
  type Readers,
} from "@/lib/blog";
import {
  dropNewPost,
  finishPost,
  isFinished,
  keepNewPost,
  takeNewPost,
} from "@/lib/blog-words";
import { chapterWhen, wall, whenLabel } from "@/lib/chapter-when";
import { focusField } from "@/lib/focus-field";
import { PHOTO_ACCEPT } from "@/lib/open-photo";
import { prepareUpload } from "@/lib/prepare-upload";
import { richTextFileIds, withImageLinks } from "@/lib/rich-text";
import { onSaveAnswers } from "@/lib/signed-out";
import { cn, saved, within15s } from "@/lib/utils";
import type { EditorPost } from "@/server/blog/read";
import { Page } from "../../../_shell/page-frame";
import { actionBar } from "../../groups/parts";
import {
  linkPreview,
  publish,
  removePost,
  restore,
  savedImages,
  submit,
} from "../actions";
import { ConfirmDialog } from "../confirm-dialog";
import { CoverThumb } from "../post-parts";
import { clock, weekday } from "../when";
import { CategoriesField } from "./categories-field";
import type { EditorData } from "./load-editor";
import { SaveLine } from "./save-line";
import { TagsField } from "./tags-field";
import { uploadBlogImage } from "./upload-image";
import { useOnLeave } from "../use-on-leave";
import { useAutosave, type Newer } from "./use-autosave";
import { useImageCrop } from "./use-image-crop";
import { VersionHistory } from "./version-history";
import { WebsiteFields } from "./website-fields";

const EMPTY: BlogFields = {
  title: "",
  coverFileId: null,
  coverDescription: "",
  categoryIds: [],
  tags: [],
  body: "",
  excerpt: "",
  readers: "members",
  slug: null,
  metaDescription: null,
  sharingImageFileId: null,
};

const READERS = [
  {
    value: "members",
    label: "Members only",
    description: "Only members, signed in to HQ.",
  },
  {
    value: "public",
    label: "Public",
    description: "Members, and anyone on the chapter website.",
  },
];

/** Where each problem's field is, in the form's order; `at` makes the id. */
const PLACES: Record<string, { id: string; label: string }> = {
  title: { id: "title", label: "Title" },
  coverFileId: { id: "cover", label: "Cover image" },
  coverDescription: {
    id: "cover-description",
    label: "Cover description",
  },
  categoryIds: { id: "categories", label: "Categories" },
  tags: { id: "tags", label: "Tags" },
  body: { id: "body", label: "Post" },
  excerpt: { id: "excerpt", label: "Excerpt" },
  slug: { id: "slug", label: "Address" },
  metaDescription: {
    id: "meta",
    label: "Description for search and sharing",
  },
  sharingImageFileId: { id: "sharing-image", label: "Sharing image" },
  publishAt: { id: "publish", label: "Time" },
};

/** In the bottom bar its label wraps rather than being cut. */
const barButton =
  "max-lg:h-auto md:max-lg:h-auto max-lg:min-h-11 max-lg:py-1 max-lg:font-semibold max-lg:whitespace-normal";

type Props = { data: EditorData; post?: EditorPost };

/**
 * Writes a new post, or edits `post`. The app keeps a page it left as it was,
 * so without the key New post would open the last one again and write over it.
 * Going back still finds the words where they were.
 */
export function PostEditor(props: Props) {
  const { bfcacheId } = useRouter();
  return props.post ? (
    <Editor key={bfcacheId} id={props.post.id} {...props} />
  ) : (
    <NewPost key={bfcacheId} {...props} />
  );
}

/**
 * A new post's id stays with its place in the browser's history. Reloading, or
 * going back to an editor the app has thrown away, builds a new one, which
 * finds the words by that id even when no save has reached the server.
 */
function NewPost(props: Props) {
  const member = props.data.memberId;
  const [id, setId] = useState(() => crypto.randomUUID());
  const placed = useRef(false);
  // Before anything can be typed, or it would be saved as a second post.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- every time, since going back shows this page again as it was
  useLayoutEffect(() => {
    const entry = entryPost(member);
    let post = entry ?? (placed.current ? id : (takeNewPost(member) ?? id));
    if (isFinished(member, post)) post = crypto.randomUUID();
    placed.current = true;
    if (post !== entry) writeEntry(member, post);
    setId(post);
  });
  // Refreshing the page writes its history entry again without the id, and the
  // editor may not render again for a while. A reload then would lose the words.
  useLayoutEffect(() => {
    let here = true;
    const put = (event: Event) => {
      const { navigationType } = event as Event & { navigationType?: string };
      if (navigationType !== "replace") return;
      // By then the app has taken this editor away if the entry is now another page's.
      queueMicrotask(() => {
        if (here && entryPost(member) === null) writeEntry(member, id);
      });
    };
    // Browsers without it put the id back when the editor next renders.
    const { navigation } = window as { navigation?: EventTarget };
    navigation?.addEventListener("currententrychange", put);
    return () => {
      here = false;
      navigation?.removeEventListener("currententrychange", put);
    };
  }, [member, id]);
  useEffect(
    () =>
      onSaveAnswers({
        signedOut: () => keepNewPost(member, id),
        saved: () => dropNewPost(member, id),
      }),
    [member, id],
  );
  return <Editor key={id} id={id} {...props} />;
}

type Entry = { blogPost?: { member: string; id: string } } | null;

/** The new post written at this place in the browser's history. */
function entryPost(member: string): string | null {
  const post = (window.history.state as Entry)?.blogPost;
  return post?.member === member ? post.id : null;
}
function writeEntry(member: string, id: string) {
  const entry = window.history.state as Entry;
  window.history.replaceState({ ...entry, blogPost: { member, id } }, "");
}

function Editor({ data, post, id }: Props & { id: string }) {
  const router = useRouter();
  // Another editor may be on the page too, left and kept out of sight.
  const uid = useId();
  const at = (field: string) => `${uid}-${field}`;
  const { publisher, timeZone } = data;
  const state = post?.state ?? "draft";
  const live = state === "published";
  const [fields, setFields] = useState(post?.fields ?? EMPTY);
  const [images, setImages] = useState(post?.images ?? {});
  const [coverName, setCoverName] = useState<string>();
  const autosave = useAutosave(
    data.memberId,
    id,
    fields,
    post?.savedAt ?? null,
    showNewer,
  );
  const exists = autosave.state.savedAt !== null;
  const editing = post !== undefined;
  useEffect(() => {
    if (editing) dropNewPost(data.memberId, id);
  }, [editing, data.memberId, id]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const problems = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState<
    "publish" | "save" | "delete" | "restore" | null
  >(null);
  /** The post was changed somewhere else; `stopped` is what that prevented. */
  const [elsewhere, setElsewhere] = useState<{ stopped?: string } | null>(null);
  const historyOpener = useRef<HTMLElement>(null);
  const elsewhereFlash = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!elsewhere) return;
    // After a dialog that just closed has given its focus back.
    const focus = window.setTimeout(() => {
      elsewhereFlash.current?.scrollIntoView({ block: "center" });
      elsewhereFlash.current?.focus();
    });
    return () => window.clearTimeout(focus);
  }, [elsewhere]);
  function closeElsewhere() {
    setElsewhere(null);
    historyOpener.current = null;
    window.setTimeout(() => document.getElementById(at("title"))?.focus());
  }
  const [open, setOpen] = useState<"schedule" | "history" | "delete" | null>(
    null,
  );
  useOnLeave(() => {
    setBusy(null);
    setOpen(null);
    setElsewhere(null);
  });
  // The text area keeps its own copy, so a restored version opens a new one.
  const [bodyVersion, setBodyVersion] = useState(0);
  /** Words this tab brought back, until their images have links. */
  const [unlinked, setUnlinked] = useState<BlogFields | null>(null);
  const { takeBack } = autosave;
  useEffect(() => {
    const words = takeBack();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the tab's storage can't be read while the page renders on the server
    if (words?.refused) setElsewhere({});
    if (!words?.fields) return;
    setFields(words.fields);
    setBodyVersion((n) => n + 1);
    setUnlinked(words.fields);
  }, [takeBack]);
  // The tab keeps only the ids of a taken-back post's images. The server gives
  // their links once it has the words, so each save asks until all are here.
  const { savedAt } = autosave.state;
  const bodyId = at("body");
  useEffect(() => {
    if (!unlinked || !savedAt) return;
    let gone = false;
    void within15s(savedImages(id), { background: true }).then(
      (links) => {
        if (gone) return;
        setImages((all) => ({ ...all, ...links }));
        // The text area keeps its own copy, with the cursor in it.
        document
          .getElementById(bodyId)
          ?.querySelectorAll<HTMLImageElement>("img[data-file-id]")
          .forEach((image) => {
            const link = links[image.dataset.fileId!];
            if (link) image.src = link;
          });
        const { coverFileId, sharingImageFileId, body } = unlinked;
        const all = [coverFileId, sharingImageFileId, ...richTextFileIds(body)];
        if (all.every((file) => !file || links[file])) setUnlinked(null);
      },
      // The next save asks again.
      () => {},
    );
    return () => {
      gone = true;
    };
  }, [unlinked, savedAt, id, bodyId]);
  const planned =
    !live && post?.publishAt && post.publishAt > data.nowIso
      ? chapterWhen(post.publishAt, timeZone)
      : null;

  const count = Object.keys(errors).length;
  useEffect(() => {
    if (count) problems.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- when problems are found, not as each is fixed
  }, [count > 0]);

  function show(copy: Pick<Newer, "fields" | "images">) {
    setFields(copy.fields);
    setImages((all) => ({ ...all, ...copy.images }));
    setCoverName(undefined);
    setErrors({});
    setBodyVersion((n) => n + 1);
  }
  /** The post was changed somewhere else, and that copy stays. */
  function showNewer(copy: Newer) {
    show(copy);
    setOpen(null);
    setElsewhere({});
  }

  const change = (next: Partial<BlogFields>) => {
    const all = { ...fields, ...next };
    setFields(all);
    autosave.changed(all);
    if (count) {
      setErrors(
        Object.fromEntries(
          Object.entries(errors).filter(([key]) => !(key in next)),
        ),
      );
    }
  };
  const addImage = (fileId: string, url: string) =>
    setImages((all) => ({ ...all, [fileId]: url }));

  const cover = useImageCrop({
    postId: id,
    inputId: at("cover"),
    onSaved: ({ fileId, url, name }) => {
      addImage(fileId, url);
      setCoverName(name);
      change({ coverFileId: fileId });
    },
  });

  async function uploadImage(file: File) {
    const prepared = await prepareUpload(file, "graphic", data.uploadSettings, {
      imagesOnly: true,
    });
    if (!prepared.ok) return prepared;
    const stored = await uploadBlogImage(id, prepared.blob, prepared.type);
    if (stored.ok) {
      addImage(stored.fileId, URL.createObjectURL(prepared.blob));
    }
    return stored;
  }

  /** Publishes or submits, now or at `when`. */
  async function finish(when: When | null) {
    if (busy) return;
    setBusy("publish");
    const stop = () => {
      const approved = live || state === "scheduled";
      setElsewhere({
        stopped:
          publisher && when
            ? approved
              ? "The time hasn't been changed."
              : "It hasn't been scheduled."
            : `${approved ? "Your changes haven't" : "It hasn't"} been ${publisher ? "published" : "submitted"}.`,
      });
      setBusy(null);
    };
    try {
      // The last save finishes first, so it never lands on top of this.
      if ((await autosave.saveNow()) === "newer") return stop();
      const input = {
        id,
        fields,
        base: autosave.base(),
        publishAt: when && wall(when),
      };
      const result = await within15s(
        publisher ? publish(input) : submit(input),
      );
      if (result.ok && result.newer) {
        autosave.adopt(result.newer.fields, result.newer.savedAt);
        showNewer(result.newer);
        return stop();
      }
      if (result.ok) {
        autosave.settled(fields);
        toast.success(
          !publisher
            ? "Sent for approval."
            : when
              ? `Scheduled for ${whenLabel(when)}.`
              : live
                ? // Placeholder copy, not yet worded by the designer.
                  "Your changes are published."
                : "told" in result && result.told
                  ? "Published. Members were notified."
                  : "Published.",
        );
        // Going back must not find this post as the draft it no longer is.
        finishPost(data.memberId, id);
        router.replace(publisher && !when ? `/blog/${id}` : "/blog?tab=drafts");
        return;
      }
      if (result.error !== "invalid-input") throw new Error(result.error);
      setErrors(
        Object.fromEntries(
          Object.entries(result.fieldErrors).map(([k, v]) => [k, v[0]!]),
        ),
      );
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error(
        publisher
          ? "Couldn't publish the post. Try again."
          : "Couldn't submit the post. Try again.",
      );
    }
    setOpen(null);
    setBusy(null);
  }

  async function saveDraft() {
    setBusy("save");
    if ((await autosave.saveNow(true)) === "saved") {
      toast.success("Saved to your drafts.");
      router.push("/blog?tab=drafts");
      return;
    }
    setBusy(null);
  }

  async function remove() {
    setBusy("delete");
    // A save after this one would make the draft again, so the last finishes.
    const unsettle = autosave.settled(fields);
    await autosave.saveNow();
    if (await saved(removePost({ postId: id, draft: true }))) {
      finishPost(data.memberId, id, true);
      toast.success("Draft deleted.");
      router.replace("/blog");
      return;
    }
    setBusy(null);
    unsettle();
    // Placeholder copy, not yet worded by the designer.
    toast.error("Couldn't delete the draft. Try again.");
  }

  async function putBack(versionId: string, done: (previous: string) => void) {
    setBusy("restore");
    const stop = () => {
      setElsewhere({ stopped: "The older version hasn't been restored." });
      setBusy(null);
    };
    try {
      if ((await autosave.saveNow()) === "newer") return stop();
      const version = await within15s(
        restore({ postId: id, versionId, base: autosave.base() }),
      );
      if (!version) throw new Error("Not restored.");
      autosave.adopt(version.fields, version.savedAt);
      if (version.newer) {
        showNewer(version);
        return stop();
      }
      show(version);
      setOpen(null);
      if (elsewhere) closeElsewhere();
      done(version.previousVersionId);
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't restore the version. Try again.");
    }
    setBusy(null);
  }
  const restoreVersion = (version: { id: string; at: string }) =>
    void putBack(version.id, (previous) =>
      toast(
        `Restored the version from ${clock(version.at, timeZone)}.`,
        withUndo(() => void putBack(previous, () => {})),
      ),
    );

  async function openHistory() {
    historyOpener.current = document.activeElement as HTMLElement | null;
    await autosave.saveNow();
    setOpen("history");
  }

  const main = publisher
    ? live
      ? "Publish changes"
      : planned
        ? `Schedule for ${whenLabel(planned)}`
        : "Publish"
    : live
      ? "Submit changes for approval"
      : planned
        ? `Submit for ${whenLabel(planned)}`
        : "Submit for approval";

  return (
    <Page
      title={post ? "Edit post" : "New post"}
      width="form"
      actions={
        exists && (
          <>
            <Button
              variant="invisible"
              onClick={() => void openHistory()}
              className="max-md:hidden"
            >
              <History aria-hidden className="text-fg-muted" />
              History
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="invisible"
                  size="icon"
                  aria-label="More for this post"
                  className="md:hidden"
                >
                  <Ellipsis aria-hidden className="text-fg-muted" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void openHistory()}>
                  <History aria-hidden />
                  History
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )
      }
      sub={
        <span
          aria-live="polite"
          className="text-[0.8125rem] leading-4.5 md:text-sm md:leading-5 lg:text-xs lg:leading-4.5"
        >
          <SaveLine
            save={autosave.state}
            state={state}
            publishAt={post?.publishAt ?? null}
            publisher={publisher}
            timeZone={timeZone}
          />
        </span>
      }
    >
      {post?.sentBack && (
        <Flash variant="attention" className="mb-4">
          <span className="block">
            <strong className="font-semibold">{post.sentBack.by}</strong> sent
            this back on {weekday(post.sentBack.at, timeZone)}: &quot;
            <span className="whitespace-pre-line">{post.sentBack.note}</span>
            &quot;
          </span>
          <span className="block">Make your changes and submit it again.</span>
        </Flash>
      )}
      {elsewhere && (
        <div
          ref={elsewhereFlash}
          tabIndex={-1}
          className="mb-4 scroll-mt-20 outline-none"
        >
          <Flash
            variant="attention"
            action={
              <>
                <Button size="small" onClick={() => void openHistory()}>
                  Version history
                </Button>
                <button
                  type="button"
                  aria-label="Close"
                  onClick={closeElsewhere}
                  className={buttonClass("invisible", "icon")}
                >
                  <X aria-hidden />
                </button>
              </>
            }
          >
            <span className="block">
              This post was changed somewhere else, so you&apos;re seeing the
              newer copy. What you wrote is in Version history.
            </span>
            {elsewhere.stopped && (
              <span className="block">{elsewhere.stopped}</span>
            )}
          </Flash>
        </div>
      )}
      {count > 0 && (
        <div ref={problems} tabIndex={-1} className="mb-4 outline-none">
          <Flash variant="danger">
            Fix {count} {count === 1 ? "problem" : "problems"} before you{" "}
            {publisher ? "publish" : "submit"}:
            <ul className="mt-1 list-disc pl-5">
              {Object.entries(PLACES)
                .filter(([key]) => errors[key])
                .map(([key, place]) => (
                  <li key={key}>
                    <a
                      href={`#${at(place.id)}`}
                      onClick={(e) => {
                        e.preventDefault();
                        focusField(at(place.id));
                      }}
                      className="inline-block py-0.5 text-link underline max-lg:py-3"
                    >
                      {place.label}: {errors[key]}
                    </a>
                  </li>
                ))}
            </ul>
          </Flash>
        </div>
      )}
      <form
        // Enter in a field never publishes.
        onSubmit={(e) => e.preventDefault()}
        noValidate
        className="flex flex-col gap-6"
      >
        <Field id={at("title")} label="Title" error={errors.title}>
          {(props) => (
            <input
              {...props}
              value={fields.title}
              onChange={(e) => change({ title: e.target.value })}
              maxLength={TITLE_MAX}
              className={fieldClass(errors.title)}
            />
          )}
        </Field>
        <div>
          <p className="font-semibold">
            Cover image
            <span className="font-normal text-fg-muted"> (Optional)</span>
          </p>
          <FileUploadField
            id={at("cover")}
            label="Cover image"
            hint="JPG, PNG, HEIC or WebP, up to 20 MB."
            accept={PHOTO_ACCEPT}
            file={
              fields.coverFileId
                ? // Placeholder copy, not yet worded by the designer.
                  { name: coverName ?? "Cover", detail: "16:9" }
                : null
            }
            preview={
              fields.coverFileId && (
                <CoverThumb url={images[fields.coverFileId] ?? null} />
              )
            }
            error={errors.coverFileId}
            onChoose={(file) => void cover.choose(file)}
            onRemove={() => change({ coverFileId: null, coverDescription: "" })}
          />
        </div>
        {fields.coverFileId && (
          <Field
            id={at("cover-description")}
            label="Cover description"
            hint="For members who use a screen reader."
            error={errors.coverDescription}
          >
            {(props) => (
              <input
                {...props}
                value={fields.coverDescription}
                onChange={(e) => change({ coverDescription: e.target.value })}
                maxLength={COVER_DESCRIPTION_MAX}
                className={fieldClass(errors.coverDescription)}
              />
            )}
          </Field>
        )}
        {data.categories.length > 0 && (
          <CategoriesField
            id={at("categories")}
            categories={data.categories}
            value={fields.categoryIds}
            error={errors.categoryIds}
            onChange={(categoryIds) => change({ categoryIds })}
          />
        )}
        <TagsField
          id={at("tags")}
          used={data.tags}
          value={fields.tags}
          error={errors.tags}
          onChange={(tags) => change({ tags })}
        />
        <Field id={at("body")} label="Post" error={errors.body}>
          {() => (
            <RichTextEditor
              key={bodyVersion}
              id={at("body")}
              label="Post"
              initialHtml={withImageLinks(
                fields.body,
                new Map(Object.entries(images)),
              )}
              onChange={(body) => change({ body })}
              placeholder="Tell the chapter what happened."
              uploadImage={uploadImage}
              describeImages
              readPreview={linkPreview}
            />
          )}
        </Field>
        <Field
          id={at("excerpt")}
          label="Excerpt"
          optional
          hint="Leave it empty and HQ uses the post's first 30 words."
          error={errors.excerpt}
        >
          {(props) => (
            <textarea
              {...props}
              rows={2}
              value={fields.excerpt}
              onChange={(e) => change({ excerpt: e.target.value })}
              maxLength={EXCERPT_MAX}
              className={cn(fieldClass(errors.excerpt), "h-auto! py-2")}
            />
          )}
        </Field>
        <Field
          id={at("readers")}
          label="Who can read it"
          below={READERS.find((r) => r.value === fields.readers)!.description}
        >
          {(props) => (
            <Select
              {...props}
              value={fields.readers}
              onChange={(readers) => change({ readers: readers as Readers })}
              options={READERS}
              className="md:w-80"
            />
          )}
        </Field>
        {fields.readers === "public" && (
          <WebsiteFields
            at={at}
            postId={id}
            fields={fields}
            images={images}
            address={data.address}
            liveSlug={post?.liveSlug ?? null}
            errors={errors}
            onChange={change}
            onImage={addImage}
          />
        )}

        <div
          data-bottom-bar
          className={cn("flex gap-2 max-lg:flex-wrap", actionBar)}
        >
          <div className="flex max-w-full min-w-min max-lg:flex-1 md:max-lg:flex-none">
            <Button
              id={at("publish")}
              variant="primary"
              busy={busy === "publish"}
              disabled={busy !== null}
              onClick={() => void finish(planned)}
              className={cn(
                barButton,
                "min-w-0 shrink max-lg:flex-1",
                !live && "rounded-r-none",
              )}
            >
              {busy === "publish"
                ? publisher
                  ? "Publishing…"
                  : "Submitting…"
                : main}
            </Button>
            {!live && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild disabled={busy !== null}>
                  <Button
                    variant="primary"
                    size="icon"
                    aria-label={`More ways to ${publisher ? "publish" : "submit"}`}
                    className="rounded-l-none border-l-white/40 max-lg:h-auto max-lg:min-h-11 max-lg:w-11"
                  >
                    <ChevronDown aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => void finish(null)}>
                    {publisher ? "Publish now" : "Submit now"}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setOpen("schedule")}>
                    Schedule…
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          <Button
            busy={busy === "save"}
            disabled={busy !== null}
            onClick={() => void saveDraft()}
            className={barButton}
          >
            Save draft
          </Button>
        </div>
        {exists && state === "draft" && (
          <Button
            variant="danger-outline"
            onClick={() => setOpen("delete")}
            className="self-start"
          >
            Delete draft…
          </Button>
        )}
      </form>
      {/* The sticky bar's room at the end of the page. */}
      <div aria-hidden className="h-17.25 lg:hidden" />
      {cover.dialog}
      {open === "schedule" && (
        <ScheduleDialog
          title="Schedule the post"
          start={planned}
          nowIso={data.nowIso}
          timeZone={timeZone}
          busy={busy === "publish"}
          onDone={(when) => (when ? void finish(when) : setOpen(null))}
        />
      )}
      {open === "history" && (
        <VersionHistory
          opener={historyOpener}
          postId={id}
          timeZone={timeZone}
          busy={busy === "restore"}
          onRestore={restoreVersion}
          onClose={() => setOpen(null)}
        />
      )}
      {open === "delete" && (
        <ConfirmDialog
          title="Delete this draft?"
          action="Delete draft"
          danger
          busy={busy === "delete"}
          onConfirm={() => void remove()}
          onClose={() => setOpen(null)}
        >
          It&apos;s gone for good.
        </ConfirmDialog>
      )}
    </Page>
  );
}
