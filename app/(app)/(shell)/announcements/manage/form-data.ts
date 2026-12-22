import { asc, isNull } from "drizzle-orm";
import type { PickableMember } from "@/components/member-picker";
import { typeChain } from "@/lib/audience";
import { builtOn, listed } from "@/lib/included-types";
import { audienceMembers } from "@/server/announcements";
import { loadReach } from "@/server/audience";
import { getChapterSettings } from "@/server/chapter-settings";
import { now } from "@/server/clock";
import type { Database } from "@/server/db";
import { accountTypes } from "@/server/db/schema";
import { loadChoices } from "@/server/free-time";
import { pickerMembers } from "@/server/groups";
import { loadMemberNames } from "@/server/members/name";
import type { Access } from "@/server/permissions/check";
import { profileViewer } from "@/server/profile-fields";
import { getUploadSettings } from "@/server/storage/files";
import { termForToday } from "@/server/terms";
import { plural } from "../../groups/parts";

// What the announcement form offers: who it can be for, with how many each
// choice reaches, and the chapter's day and time zone for scheduling.

export async function loadFormData(db: Database, access: Access) {
  const term = await termForToday(db);
  const [
    settings,
    types,
    choices,
    people,
    reach,
    everyone,
    board,
    upload,
    names,
  ] = await Promise.all([
    getChapterSettings(db),
    db
      .select({
        id: accountTypes.id,
        name: accountTypes.name,
        pluralName: accountTypes.pluralName,
      })
      .from(accountTypes)
      .where(isNull(accountTypes.deletedAt))
      .orderBy(asc(accountTypes.sortOrder), asc(accountTypes.name)),
    loadChoices(db),
    profileViewer(db, access).then((viewer) => pickerMembers(db, viewer)),
    loadReach(db, term?.id ?? null),
    audienceMembers(db, { kind: "everyone" }),
    audienceMembers(db, { kind: "executive-board" }),
    getUploadSettings(db),
    loadMemberNames(db, [access.memberId]),
  ]);
  // Keyed by plain id for the browser: the ids are unique across kinds.
  const reached: Record<string, string[]> = {};
  for (const [key, ids] of reach.members)
    reached[key.slice(key.indexOf(":") + 1)] = [...ids];
  const count = (id: string) => reached[id]?.length ?? 0;
  const offered = types.map((t) => ({
    id: t.id,
    plural: t.pluralName || t.name,
    count: count(t.id),
    // The types it builds on, nearest first: choosing one of them brings it.
    chain: typeChain(reach.buildsOn, t.id).slice(1),
  }));
  const pickable: PickableMember[] = [
    ...offered.map((t) => {
      const covers = plural(t.count, "member");
      const [first, ...rest] = builtOn(offered, t.id);
      return {
        id: t.id,
        name: t.plural,
        initials: "",
        detail: `Account type · ${covers}`,
        // One line that can't wrap, so only the first is named.
        found: first
          ? `${covers} · includes ${first}${rest.length ? ` and ${rest.length} more` : ""}`
          : covers,
        note: first && `Includes ${listed([first, ...rest])}`,
        kind: "account-type" as const,
      };
    }),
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
    // Who posts, for the banner's and pop-up's previews.
    poster: { name: me?.name ?? "", initials: me?.initials ?? "" },
    timeZone: settings.timeZone,
    nowIso: now().toISOString(),
    everyoneCount: everyone.length,
    boardCount: board.length,
    accountTypes: offered,
    // Some account types starts with Actives ticked.
    activesId: types.find((t) => t.name === "Active")?.id ?? null,
    pickable,
    reach: reached,
    uploadSettings: upload,
  };
}

export type FormData = Awaited<ReturnType<typeof loadFormData>>;
