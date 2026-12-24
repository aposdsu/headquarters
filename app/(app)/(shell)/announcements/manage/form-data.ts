import type { PickableMember } from "@/components/member-picker";
import { audienceMembers } from "@/server/announcements";
import { loadReach, typesInOrder } from "@/server/audience";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { now } from "@/server/clock";
import type { Database } from "@/server/db";
import { loadChoices } from "@/server/free-time";
import { pickerMembers } from "@/server/groups";
import { loadMemberNames } from "@/server/members/name";
import { loadPhotoUrls } from "@/server/members/photos";
import type { Access } from "@/server/permissions/check";
import { profileViewer } from "@/server/profile-fields";
import { getUploadSettings } from "@/server/storage/files";
import { termForToday } from "@/server/terms";
import { plural } from "../../groups/parts";

// What the announcement form offers: who it can be for, with how many each
// choice reaches, and the chapter's day and time zone for scheduling.

export async function loadFormData(db: Database, access: Access) {
  const [term, settings] = await Promise.all([
    termForToday(db),
    getChapterSettings(db),
  ]);
  const [
    types,
    choices,
    people,
    reach,
    everyone,
    board,
    upload,
    names,
    photos,
  ] = await Promise.all([
    typesInOrder(db),
    loadChoices(db),
    profileViewer(db, access).then((viewer) => pickerMembers(db, viewer)),
    loadReach(db, term?.id ?? null, { day: chapterToday(settings.timeZone) }),
    audienceMembers(db, { kind: "everyone" }),
    audienceMembers(db, { kind: "executive-board" }),
    getUploadSettings(db),
    loadMemberNames(db, [access.memberId]),
    loadPhotoUrls(db, [access.memberId], "small"),
  ]);
  // Keyed by plain id for the browser: the ids are unique across kinds.
  const reached: Record<string, string[]> = {};
  for (const [key, ids] of reach.members)
    reached[key.slice(key.indexOf(":") + 1)] = [...ids];
  const count = (id: string) => reached[id]?.length ?? 0;
  const accountTypes = types
    .filter((t) => !t.deleted)
    .map((t) => ({ ...t, count: count(t.id) }));
  const pickable: PickableMember[] = [
    ...accountTypes.map((t) => ({
      id: t.id,
      name: t.plural,
      initials: "",
      detail: "",
      kind: "account-type" as const,
    })),
    ...choices.groups.map((g) => ({
      id: g.id,
      name: g.name,
      initials: "",
      detail: plural(count(g.id), "member"),
      kind: "group" as const,
    })),
    ...choices.positions.map((p) => ({
      id: p.id,
      name: p.name,
      initials: "",
      detail: p.groupName,
      kind: "position" as const,
    })),
    ...people,
  ];
  const me = names.get(access.memberId);
  return {
    // Who posts a new one, for the previews.
    poster: {
      id: access.memberId,
      name: me?.name ?? "",
      initials: me?.initials ?? "",
      photoUrl: photos.get(access.memberId) ?? null,
    },
    timeZone: settings.timeZone,
    nowIso: now().toISOString(),
    everyoneCount: everyone.length,
    boardCount: board.length,
    accountTypes,
    // Some account types starts with Actives ticked.
    activesId: accountTypes.find((t) => t.name === "Active")?.id ?? null,
    pickable,
    reach: reached,
    uploadSettings: upload,
  };
}

export type FormData = Awaited<ReturnType<typeof loadFormData>>;
