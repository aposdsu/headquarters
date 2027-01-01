"use client";

import { Check, ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
} from "react";
import { toast } from "sonner";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { useUnsavedUploads } from "@/components/use-unsaved-uploads";
import {
  EditableLinkPreviewCard,
  LinkPreviewSkeleton,
} from "@/components/link-preview-card";
import { MemberPicker } from "@/components/member-picker";
import { startsAfresh } from "@/components/starts-afresh";
import { ScheduleDialog } from "@/components/schedule-dialog";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import {
  FileUploadField,
  type ChosenFile,
} from "@/components/ui/file-upload-field";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { windowError, type When } from "@/lib/announcement-windows";
import {
  BANNER_TEXT_MAX,
  loneLinks,
  type AnnouncementAudience,
  type Priority,
} from "@/lib/announcements";
import { coversEveryone } from "@/lib/counted-words";
import { chapterWhen, wall, whenIso, whenLabel } from "@/lib/chapter-when";
import {
  bringsOthers,
  includedWith,
  pickedTypes,
  reachedLine,
  typeLine,
} from "@/lib/included-types";
import { saidKeptFirst } from "@/lib/kept-first";
import { lastingError } from "@/lib/lasting-error";
import { prepareUpload } from "@/lib/prepare-upload";
import { cn, failedText, noAnswer, within15s } from "@/lib/utils";
import type { ActionResult } from "@/server/actions/define";
import type {
  AnnouncementDraft,
  AnnouncementView,
} from "@/server/announcements";
import type { LinkPreview } from "@/server/links/preview";
import { Page } from "../../../_shell/page-frame";
import { plural } from "../../groups/parts";
import {
  discardImageUpload,
  finishImageUpload,
  linkPreview,
  post,
  reachOf,
  startImageUpload,
  update,
} from "../actions";
import { ConfirmPosting, type Posting } from "./confirm-posting";
import type { FormData } from "./form-data";
import {
  BannerSection,
  bannerTextOf,
  OptionalSection,
  PopupSection,
  popupShows,
  popupTextOf,
  type BannerState,
  type PopupState,
} from "./window-fields";

type Kind = AnnouncementAudience["kind"];

const WHO: { value: Kind; label: string }[] = [
  { value: "everyone", label: "Everyone" },
  { value: "executive-board", label: "Executive board" },
  { value: "account-types", label: "Some account types" },
  { value: "custom", label: "Something else…" },
];

const PRIORITY: { value: Priority; label: string; below: string }[] = [
  {
    value: "standard",
    label: "Standard",
    below: "Members are notified according to their settings.",
  },
  {
    value: "important",
    label: "Important",
    below: "Marked Important in Announcements and in members' notifications.",
  },
];

const URL_ONLY = /^https?:\/\/\S+$/;

const MANAGE = "/announcements/manage";

/** A failure's message in both forms, shown by whether any answer came back. */
function failure(sentence: string) {
  const answered = lastingError(`${sentence} Try again.`);
  const unanswered = lastingError(
    `${sentence} Check your connection and try again.`,
  );
  return {
    show: (error: unknown) => (noAnswer(error) ? unanswered : answered).show(),
    clear() {
      answered.clear();
      unanswered.clear();
    },
  };
}

const notPosted = failure("Couldn't post the announcement.");
const notScheduled = failure("Couldn't schedule the announcement.");
const notSaved = failure("Couldn't save the announcement.");
const notCounted = failure("Couldn't count who it goes to.");
const notAdded = "Couldn't add the image.";

/** One text for an audience, whatever order it was chosen in. */
const audienceKey = (audience: AnnouncementAudience) =>
  JSON.stringify(
    Object.entries(audience)
      .map(([k, v]) => [k, Array.isArray(v) ? v.toSorted() : v])
      .toSorted(),
  );

type Props = { data: FormData; draft?: AnnouncementDraft };

/** The new announcement form, or the edit form with `draft`. */
export const AnnouncementForm = startsAfresh(Form);

function Form({ data, draft }: Props) {
  const router = useRouter();
  const [id] = useState(() => draft?.id ?? crypto.randomUUID());
  const [text, setText] = useState(draft?.text ?? "");
  const [cards, setCards] = useState<
    { url: string; preview: LinkPreview | null }[]
  >(draft?.cards ?? []);
  const [removed, setRemoved] = useState<string[]>([]);
  const [image, setImage] = useState<
    | (ChosenFile & {
        fileId: string | null;
        /** Where it's shown from: the saved one's address, or the file itself. */
        shown?: string | Blob;
      })
    | null
  >(
    draft?.image
      ? {
          fileId: draft.image.fileId,
          name: draft.image.name,
          detail: "",
          shown: draft.image.url,
        }
      : null,
  );
  const [imageError, setImageError] = useState<string>();
  /** The upload under way, until another image is chosen or it's removed. */
  const imageUpload = useRef<object>(null);
  const uploading = image !== null && !image.fileId;
  const [description, setDescription] = useState(
    draft?.image?.description ?? "",
  );
  const start = draft?.audience;
  const [kind, setKind] = useState<Kind>(start?.kind ?? "everyone");
  const [typeIds, setTypeIds] = useState<string[]>(
    start?.kind === "account-types"
      ? start.accountTypeIds
      : data.activesId
        ? [data.activesId]
        : [],
  );
  const [chosen, setChosen] = useState<string[]>(
    start?.kind === "custom"
      ? [
          ...start.accountTypeIds,
          ...start.groupIds,
          ...start.positionIds,
          ...start.memberIds,
        ]
      : [],
  );
  const [priority, setPriority] = useState<Priority>(
    draft?.priority ?? "standard",
  );
  const [postAt, setPostAt] = useState<When | null>(() => {
    if (!draft?.postAt || draft.posted) return null;
    return chapterWhen(draft.postAt, data.timeZone);
  });
  const [scheduling, setScheduling] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  /** Who it goes to is being counted, after the button and before the preview. */
  const [counting, setCounting] = useState(false);
  /** What was asked about before it goes out, and what saves if they say yes. */
  const [asking, setAsking] = useState<(Posting & { input: unknown }) | null>(
    null,
  );
  /** A save that would tell people got no answer, so it may have told them. */
  const mayHaveTold = useRef(false);
  const poster = draft?.poster ?? data.poster;

  // "Show from" starts as now, on the quarter hour just gone.
  const today = chapterWhen(data.nowIso, data.timeZone);
  const startNow: When = { ...today, time: today.time - (today.time % 15) };
  // A start left out when posting is the posting time, which the quarter-hour
  // list can't show, so the form restores it on its quarter hour: the action
  // moves it back up to when the announcement posted.
  const savedWindow = (w: { from: string; until: string } | undefined) => {
    const from = w ? chapterWhen(w.from, data.timeZone) : startNow;
    return {
      from: { ...from, time: from.time - (from.time % 15) },
      until: w ? chapterWhen(w.until, data.timeZone) : null,
    };
  };
  const [banner, setBanner] = useState<BannerState>(() => ({
    on: Boolean(draft?.banner),
    text: draft?.banner?.text ?? "",
    textTouched: Boolean(draft?.banner),
    tone: draft?.banner?.tone ?? "warning",
    window: savedWindow(draft?.banner ?? undefined),
  }));
  const [popup, setPopup] = useState<PopupState>(() => ({
    on: Boolean(draft?.popup),
    title: draft?.popup?.title ?? "",
    text: draft?.popup?.text ?? "",
    textTouched: Boolean(draft?.popup),
    window: savedWindow(draft?.popup ?? undefined),
  }));

  // Going back shows the form as it was left, ready to use again.
  useEffect(
    () => () => {
      setSaving(false);
      setCounting(false);
    },
    [],
  );

  // Anything typed or chosen counts as a change to ask about before leaving.
  const typed = [
    text,
    image?.fileId ?? image?.name,
    description,
    kind,
    typeIds,
    chosen,
    priority,
    postAt,
    banner,
    popup,
    removed,
  ];
  const uploaded = useUnsavedUploads(discardImageUpload);
  const { go, saved, question } = useAskBeforeLeaving({
    onLeave: uploaded.discardAll,
    typed,
    showsSaved: !!draft,
    saving,
  });

  const lone = loneLinks(text);
  const shownCards = cards.filter(
    (c, i) =>
      lone.includes(c.url) &&
      !removed.includes(c.url) &&
      cards.findIndex((o) => o.url === c.url) === i,
  );

  const clearAudienceError = () =>
    setErrors((all) =>
      Object.fromEntries(Object.entries(all).filter(([k]) => k !== "audience")),
    );

  const covers = (ids: string[]) => {
    const kinds = new Map(data.pickable.map((p) => [p.id, p.kind]));
    const people = new Set<string>();
    for (const id of ids) {
      if ((kinds.get(id) ?? "member") === "member") people.add(id);
      else for (const m of data.reach[id] ?? []) people.add(m);
    }
    return people.size;
  };

  function audience(): AnnouncementAudience {
    if (kind === "account-types") {
      return { kind, accountTypeIds: typeIds };
    }
    if (kind === "custom") {
      const of = (k: string) =>
        chosen.filter(
          (id) =>
            (data.pickable.find((p) => p.id === id)?.kind ?? "member") === k,
        );
      return {
        kind,
        accountTypeIds: of("account-type"),
        groupIds: of("group"),
        positionIds: of("position"),
        memberIds: of("member"),
      };
    }
    return { kind };
  }

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const url = e.clipboardData.getData("text/plain").trim();
    if (!URL_ONLY.test(url)) return;
    // The link goes in by hand so its place in the text is known.
    e.preventDefault();
    const el = e.currentTarget;
    const at = el.selectionStart;
    const next = text.slice(0, at) + url + text.slice(el.selectionEnd);
    setText(next);
    requestAnimationFrame(() =>
      el.setSelectionRange(at + url.length, at + url.length),
    );
    // Only a link on a line of its own gets a card.
    if (!loneLinks(next).includes(url) || cards.some((c) => c.url === url)) {
      return;
    }
    setRemoved((r) => r.filter((u) => u !== url));
    setCards((c) => [...c, { url, preview: null }]);
    void linkPreview(url)
      .catch(() => null)
      .then((preview) =>
        setCards((c) =>
          preview
            ? c.map((card) => (card.url === url ? { url, preview } : card))
            : c.filter((card) => card.url !== url),
        ),
      );
  };

  const chooseImage = async (file: File) => {
    const upload = {};
    imageUpload.current = upload;
    setImageError(undefined);
    setImage({ fileId: null, name: file.name, detail: "Uploading…" });
    const failed = `${notAdded} Try again.`;
    const refuse = (reason: string) => {
      if (imageUpload.current !== upload) return;
      setImage(null);
      setImageError(reason);
    };
    try {
      const prepared = await prepareUpload(
        file,
        "graphic",
        data.uploadSettings,
        { imagesOnly: true },
      );
      if (!prepared.ok) return refuse(prepared.reason);
      const link = await within15s(
        startImageUpload({
          kind: "announcement-image",
          contentType: prepared.type,
          size: prepared.blob.size,
          belongsToType: "announcement",
          belongsToId: id,
        }),
        { read: true },
      );
      if (!link.ok) {
        return refuse(
          link.error === "invalid-input" && link.fieldErrors.size
            ? link.fieldErrors.size[0]!
            : failed,
        );
      }
      const put = await fetch(link.data.url, {
        method: "PUT",
        body: prepared.blob,
        headers: { "Content-Type": prepared.type },
        signal: AbortSignal.timeout(15_000),
      });
      if (!put.ok) return refuse(failed);
      // Left unfinished, a file nobody wants is deleted by the daily sweep.
      if (imageUpload.current !== upload) return;
      const done = await within15s(
        finishImageUpload({ fileId: link.data.fileId }),
        { read: true },
      );
      if (!done.ok) return refuse(failed);
      if (imageUpload.current !== upload) return;
      uploaded.track(link.data.fileId);
      setImage({
        fileId: link.data.fileId,
        name: file.name,
        detail: `${Math.max(1, Math.round(prepared.blob.size / 1024))} KB`,
        shown: prepared.blob,
      });
    } catch (error) {
      refuse(failedText(error, notAdded));
    }
  };

  // Who an edit to a posted one would tell, for the line at the top of the
  // form: only people it adds, so nobody while it's for the same people.
  const chosenAudience = audience();
  const chosenKey = audienceKey(chosenAudience);
  const samePeople =
    !!draft?.posted && chosenKey === audienceKey(draft.audience);
  const [counted, setCounted] = useState<{ of: string; notified: number }>();
  const countFor = draft?.posted && !samePeople ? chosenKey : null;
  useEffect(() => {
    if (!countFor) return;
    let live = true;
    within15s(
      reachOf({
        id,
        written: Object.fromEntries(
          JSON.parse(countFor),
        ) as AnnouncementAudience,
      }),
      { background: true },
    ).then(
      (r) =>
        live && r.ok && setCounted({ of: countFor, notified: r.data.notified }),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [countFor, id]);
  const toTell = samePeople
    ? 0
    : counted?.of === chosenKey
      ? counted.notified
      : null;

  /** The announcement as members will see it, for the preview. */
  function asMembersSee(audienceLine: string): AnnouncementView {
    const cardsIn = (words: string) =>
      loneLinks(words).flatMap((url) => {
        const card = shownCards.find((c) => c.url === url);
        return card?.preview ? [{ url, preview: card.preview }] : [];
      });
    const live = (w: When) => wall(w) > wall(today);
    const popupWords = popupShows(popup, text).trim();
    return {
      id,
      text: text.trim(),
      poster,
      postedAt: draft?.postedAt ?? null,
      postAt: postAt && whenIso(postAt, data.timeZone),
      edited: !!draft?.posted,
      pinned: false,
      priority,
      execBoard: kind === "executive-board",
      audienceLine,
      image: image?.shown
        ? {
            url:
              typeof image.shown === "string"
                ? image.shown
                : URL.createObjectURL(image.shown),
            description,
          }
        : null,
      cards: cardsIn(text),
      banner: banner.on
        ? {
            tone: banner.tone,
            text: bannerTextOf(banner, text).trim(),
            from: wall(banner.window.from),
            until: wall(banner.window.until!),
            live: live(banner.window.until!),
          }
        : null,
      popup: popup.on
        ? {
            title: popup.title.trim(),
            text: popupWords,
            from: wall(popup.window.from),
            until: wall(popup.window.until!),
            live: live(popup.window.until!),
            cards: cardsIn(popupWords),
          }
        : null,
    };
  }

  function stopAsking() {
    const url = asking?.view.image?.url;
    if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
    setAsking(null);
  }

  /** Checks the form, then shows what goes out and to whom before it does. */
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (saving || counting || uploading) return;
    notSaved.clear();
    notPosted.clear();
    notScheduled.clear();
    notCounted.clear();
    const found: Record<string, string> = {};
    if (!text.trim()) found.text = "Write the announcement before posting it.";
    if (kind === "account-types" && !typeIds.length) {
      found.audience = "Choose at least one account type.";
    }
    if (kind === "custom" && !chosen.length) {
      found.audience = "Choose who it's for.";
    }
    // A window already saved and not changed is left alone, even once ended.
    const posting = postAt ?? today;
    const changed = (w: When | null, saved: string | undefined) =>
      !saved || !w || wall(w) !== wall(chapterWhen(saved, data.timeZone));
    if (banner.on) {
      const shown = bannerTextOf(banner, text);
      if (!shown.trim()) found.bannerText = "Enter the banner text.";
      else if (shown.length > BANNER_TEXT_MAX) {
        found.bannerText = "Keep the banner text to 120 characters or fewer.";
      }
      const problem = windowError("banner", banner.window, today, posting);
      if (problem && changed(banner.window.until, draft?.banner?.until)) {
        found.bannerUntil = problem;
      }
    }
    if (popup.on) {
      if (!popup.title.trim()) found.popupTitle = "Give the pop-up a title.";
      const problem = windowError("pop-up", popup.window, today, posting);
      if (problem && changed(popup.window.until, draft?.popup?.until)) {
        found.popupUntil = problem;
      }
    }
    setErrors(found);
    if (Object.keys(found).length) return;
    const input = {
      id,
      text,
      imageFileId: image?.fileId ?? null,
      imageDescription: image ? description : null,
      audience: chosenAudience,
      priority,
      postAt: postAt ? wall(postAt) : null,
      cardLinks: shownCards.filter((c) => c.preview).map((c) => c.url),
      // Collapsing a section turns it off: leaving its fields out ends it.
      ...(banner.on && {
        bannerText: bannerTextOf(banner, text),
        bannerTone: banner.tone,
        bannerFrom: wall(banner.window.from),
        bannerUntil: wall(banner.window.until!),
      }),
      ...(popup.on && {
        popupTitle: popup.title,
        popupText: popupTextOf(popup, text),
        popupFrom: wall(popup.window.from),
        popupUntil: wall(popup.window.until!),
      }),
    };
    if (samePeople) return save(input);
    setCounting(true);
    const urgent =
      banner.on &&
      banner.tone === "urgent" &&
      wall(banner.window.until!) > wall(today);
    try {
      const reach = await within15s(
        reachOf({
          id: draft?.id ?? null,
          written: chosenAudience,
        }),
        { read: true },
      );
      if (!reach.ok) throw new Error(reach.error);
      // Fewer people, or others who already had it: nobody to tell.
      if (draft?.posted && !reach.data.notified) {
        setCounting(false);
        return save(input);
      }
      setAsking({
        way: draft?.posted ? "save" : postAt ? "schedule" : "post",
        input,
        view: asMembersSee(reach.data.audienceLine),
        reach: reach.data,
        urgent,
        when: postAt ? whenLabel(postAt) : undefined,
      });
    } catch (error) {
      notCounted.show(error);
    }
    setCounting(false);
  }

  async function save(input: unknown) {
    notSaved.clear();
    notPosted.clear();
    notScheduled.clear();
    setSaving(true);
    let answered = false;
    try {
      const result = await within15s<
        ActionResult<{
          id: string;
          changed?: boolean;
          posted?: boolean;
          notified?: number;
        }>
      >(draft ? update(input) : post(input));
      answered = true;
      // Closed first, so going back to this page doesn't show it again.
      if (result.ok) stopAsking();
      if (result.ok && result.data.changed) {
        // An earlier try got through and only its answer was lost.
        const { posted } = result.data;
        saidKeptFirst(
          { keptFirst: true },
          {
            label: "Edit",
            onClick: () => router.push(`${MANAGE}/${id}`),
          },
        );
        saved();
        router.push(posted ? MANAGE : `${MANAGE}?tab=scheduled`);
        return;
      }
      if (result.ok) {
        toast.success(
          draft?.posted
            ? savedLine(result.data.notified ?? 0, mayHaveTold.current)
            : postAt
              ? `Scheduled for ${whenLabel(postAt)}.`
              : "Posted.",
        );
        saved();
        router.push(postAt ? `${MANAGE}?tab=scheduled` : MANAGE);
        return;
      }
      if (result.error !== "invalid-input") throw new Error(result.error);
      // The form shows what to change.
      stopAsking();
      setErrors(
        Object.fromEntries(
          Object.entries(result.fieldErrors).map(([k, v]) => [k, v[0]!]),
        ),
      );
    } catch (error) {
      if (!answered && asking) mayHaveTold.current = true;
      (draft?.posted ? notSaved : postAt ? notScheduled : notPosted).show(
        error,
      );
    }
    setSaving(false);
  }

  const whoBelow =
    kind === "everyone"
      ? coversEveryone(data.everyoneCount)
      : kind === "executive-board"
        ? `Only this term's executive board and the admins see it. Covers ${plural(data.boardCount, "member")}.`
        : kind === "account-types"
          ? "Choose which account types. Types that build on them are included."
          : "Groups, positions or single members.";

  const typeCount = covers(typeIds);
  const chosenCount = covers(chosen);
  const types = data.accountTypes;
  // What the pop-up's preview says it's for, as a row would.
  const audienceLine =
    kind === "everyone"
      ? "Everyone"
      : kind === "executive-board"
        ? "Executive board"
        : kind === "account-types"
          ? reachedLine(types, typeIds)
          : chosen.length
            ? reachedLine(
                types,
                chosen.filter(
                  (id) =>
                    data.pickable.find((p) => p.id === id)?.kind ===
                    "account-type",
                ),
                (["group", "position", "member"] as const).flatMap((k) =>
                  chosen
                    .map((id) => data.pickable.find((p) => p.id === id))
                    .filter(
                      (p) => p !== undefined && (p.kind ?? "member") === k,
                    )
                    .map((p) => p!.name),
                ),
              )
            : "Chosen people";

  return (
    <Page title={draft ? "Edit announcement" : "New announcement"} width="form">
      <form onSubmit={submit} noValidate className="flex flex-col gap-6">
        {draft?.posted && <WhoIsTold count={toTell} />}
        <div>
          <Field id="announcement-text" label="Text" error={errors.text}>
            {(props) => (
              <textarea
                {...props}
                value={text}
                onChange={(e) => setText(e.target.value)}
                onPaste={onPaste}
                rows={6}
                maxLength={5000}
                className={cn(
                  fieldClass(errors.text),
                  "h-auto py-2 md:h-auto lg:h-auto",
                )}
              />
            )}
          </Field>
          {shownCards.length > 0 && (
            <div className="mt-3 flex flex-col gap-2">
              {shownCards.map((c) => {
                const drop = () => setRemoved((r) => [...r, c.url]);
                return c.preview ? (
                  <EditableLinkPreviewCard
                    key={c.url}
                    preview={c.preview}
                    onRemove={drop}
                  />
                ) : (
                  <LinkPreviewSkeleton key={c.url} onRemove={drop} />
                );
              })}
            </div>
          )}
        </div>

        <div>
          <p className="font-semibold">
            Image <span className="font-normal text-fg-muted">(Optional)</span>
          </p>
          <FileUploadField
            id="announcement-image"
            label="Image"
            hint="One image, PNG or JPG. It shows under the text."
            accept="image/*"
            file={image}
            error={imageError ?? errors.imageFileId}
            onChoose={(f) => void chooseImage(f)}
            onRemove={() => {
              imageUpload.current = null;
              setImage(null);
            }}
          />
        </div>
        {image && (
          <Field
            id="announcement-image-description"
            label="Image description"
            hint="For members who use a screen reader."
          >
            {(props) => (
              <input
                {...props}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={300}
                className={fieldClass()}
              />
            )}
          </Field>
        )}

        <div>
          <Field
            id="announcement-who"
            label="Audience"
            below={whoBelow}
            error={
              kind === "everyone" || kind === "executive-board"
                ? errors.audience
                : undefined
            }
          >
            {(props) => (
              <Select
                {...props}
                value={kind}
                onChange={(v) => {
                  setKind(v as Kind);
                  clearAudienceError();
                }}
                options={WHO}
                className="md:w-80"
              />
            )}
          </Field>
          {kind === "account-types" && (
            <div className="mt-3">
              <div className="flex flex-col gap-3 max-lg:gap-0">
                {types.map((t) => {
                  const locked = includedWith(types, typeIds, t).length > 0;
                  return (
                    <CheckboxRow
                      key={t.id}
                      checked={locked || typeIds.includes(t.id)}
                      disabled={locked}
                      onCheckedChange={(on) =>
                        setTypeIds((ids) =>
                          on ? [...ids, t.id] : ids.filter((i) => i !== t.id),
                        )
                      }
                      detail={typeLine(types, typeIds, t)}
                    >
                      {t.plural}
                    </CheckboxRow>
                  );
                })}
              </div>
              {typeIds.length ? (
                <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                  Covers {plural(typeCount, "member")}
                  {bringsOthers(types, typeIds) &&
                    ". To leave a type out, choose groups or members under Something else…"}
                </p>
              ) : (
                <FieldError id="announcement-who-error">
                  Choose at least one account type.
                </FieldError>
              )}
            </div>
          )}
          {kind === "custom" && (
            <div className="mt-3">
              <MemberPicker
                members={pickedTypes(data.pickable, types, chosen)}
                chosen={chosen}
                onChange={(ids) => {
                  setChosen(ids);
                  clearAudienceError();
                }}
                label="Choose who it's for"
                title="Choose who it's for"
                placeholder="Search people, groups and positions"
                chosenDetail
              />
              {errors.audience ? (
                <FieldError id="announcement-who-error">
                  {errors.audience}
                </FieldError>
              ) : (
                chosen.length > 0 && (
                  <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                    Covers {plural(chosenCount, "member")}
                    {bringsOthers(types, chosen) &&
                      ". To leave a type out, choose groups or members instead."}
                  </p>
                )
              )}
            </div>
          )}
        </div>

        <Field
          id="announcement-priority"
          label="Priority"
          below={PRIORITY.find((p) => p.value === priority)!.below}
        >
          {(props) => (
            <Select
              {...props}
              value={priority}
              onChange={(v) => setPriority(v as Priority)}
              options={PRIORITY}
              className="md:w-80"
            />
          )}
        </Field>
        {errors.postAt && (
          <FieldError id="announcement-post-at-error">
            {errors.postAt}
          </FieldError>
        )}

        <div className="flex flex-col gap-4">
          <OptionalSection
            title="Show a banner"
            open={banner.on}
            onToggle={() => setBanner((b) => ({ ...b, on: !b.on }))}
          >
            <BannerSection
              state={banner}
              onChange={setBanner}
              announcementText={text}
              poster={poster.name}
              execBoard={kind === "executive-board"}
              today={today.date}
              now={today}
              error={errors.bannerUntil}
              textError={errors.bannerText}
            />
          </OptionalSection>
          <OptionalSection
            title="Show a pop-up when members open the app"
            open={popup.on}
            onToggle={() => setPopup((p) => ({ ...p, on: !p.on }))}
          >
            <PopupSection
              state={popup}
              onChange={setPopup}
              announcementText={text}
              poster={poster}
              execBoard={kind === "executive-board"}
              audienceLine={audienceLine}
              today={today.date}
              postedOn={
                (draft?.postedAt
                  ? chapterWhen(draft.postedAt, data.timeZone)
                  : (postAt ?? today)
                ).date
              }
              now={today}
              error={errors.popupUntil}
              titleError={errors.popupTitle}
            />
          </OptionalSection>
        </div>

        <div className="flex flex-wrap gap-2">
          {draft?.posted ? (
            <Button
              type="submit"
              variant="primary"
              busy={saving || counting}
              disabled={uploading}
            >
              {saving ? "Saving…" : uploading ? "Uploading…" : "Save changes"}
            </Button>
          ) : (
            <div className="flex">
              <Button
                type="submit"
                variant="primary"
                busy={saving || counting}
                disabled={uploading}
                className="rounded-r-none"
              >
                {uploading
                  ? "Uploading…"
                  : postAt
                    ? `Schedule for ${whenLabel(postAt)}`
                    : "Post"}
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild disabled={saving}>
                  <Button
                    variant="primary"
                    size="icon"
                    aria-label="More ways to post"
                    className="rounded-l-none border-l-white/40 md:size-10 lg:size-8"
                  >
                    <ChevronDown aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                {/* Plain items with a check on the chosen way: "Schedule…"
                    opens a dialog each time, even when already chosen. */}
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => setPostAt(null)}>
                    <Check aria-hidden className={cn(postAt && "invisible")} />
                    Post now
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => setScheduling(true)}>
                    <Check aria-hidden className={cn(!postAt && "invisible")} />
                    Schedule…
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
          <Button
            variant="invisible"
            disabled={saving}
            onClick={() => go(MANAGE)}
          >
            Cancel
          </Button>
        </div>
      </form>
      {question}
      <ConfirmPosting
        posting={asking}
        nowIso={data.nowIso}
        timeZone={data.timeZone}
        busy={saving}
        back="Back to editing"
        onConfirm={() => void save(asking!.input)}
        onClose={stopAsking}
      />
      {scheduling && (
        <ScheduleDialog
          title="Schedule the announcement"
          start={postAt}
          nowIso={data.nowIso}
          timeZone={data.timeZone}
          onDone={(when) => {
            if (when) setPostAt(when);
            setScheduling(false);
          }}
        />
      )}
    </Page>
  );
}

const are = (count: number) => (count === 1 ? "is" : "are");

const savedLine = (notified: number, mayHaveTold: boolean) =>
  notified
    ? `Saved. ${plural(notified, "member")} ${are(notified)} notified.`
    : mayHaveTold
      ? "Saved. Anyone your first try notified isn't notified again."
      : "Saved. Nobody is notified again.";

/** Who saving a posted announcement tells; null while they're being counted. */
function WhoIsTold({ count }: { count: number | null }) {
  if (count === 0) {
    return (
      <Flash variant="info">
        <span className="font-semibold">Nobody is notified when you save.</span>
        <span className="block">
          For a change members have to see, post a new announcement.
        </span>
      </Flash>
    );
  }
  return (
    <Flash variant="info">
      <span className="font-semibold">
        {count === null
          ? "Only people you add are notified when you save."
          : `${plural(count, "member")} you added ${are(count)} notified when you save.`}
      </span>
      <span className="block">
        Everyone else sees the change without a notification.
      </span>
    </Flash>
  );
}
