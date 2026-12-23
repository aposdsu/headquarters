import { KeyRound } from "lucide-react";
import { notFound } from "next/navigation";
import { z } from "zod";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import {
  loadPermissionSources,
  type NamedSource,
  type SourcedPermission,
} from "@/server/permissions/sources";
import { getRequestAccess } from "@/server/request";
import { FORMER_MEMBER, loadNamesOrFormer } from "@/server/members/name";
import { Page } from "../../../../_shell/page-frame";
import { Facts } from "../../../groups/parts";
import { grantLine } from "../../../permissions/parts";
import { NoPermission } from "../../../settings/frame";
import { SourceList, type Line, type Row } from "./source-list";

// Where someone's permissions come from. Members see their own; anyone who
// can change permissions sees everyone's.
export const instant = false;

export default async function MemberPermissionsPage({
  params,
}: PageProps<"/members/[id]/permissions">) {
  await requireFeature("roles-and-grants");
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) notFound();
  const access = await getRequestAccess();
  const own = access?.memberId === id.data;
  if (!access || (!own && !can(access, "change-permissions"))) {
    return (
      <Page title="Permissions" width="list">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const names = await loadNamesOrFormer(db, [id.data]);
  const member = names.get(id.data);
  // A deleted account can do nothing, and its name isn't kept here.
  if (!member || member.name === FORMER_MEMBER) notFound();
  const { name, firstName } = member;
  const [found, { timeZone }] = await Promise.all([
    loadPermissionSources(db, id.data),
    getChapterSettings(db),
  ]);

  const line = (s: NamedSource, takenAway: boolean): Line => {
    if (s.kind === "admin") {
      return { icon: "admin", text: "Admin role · no term" };
    }
    if (s.kind === "role") {
      return {
        icon: s.holder.kind,
        text: `${s.roleName} · ${grantLine(s.holder, s.termName)}`,
      };
    }
    const day = formatChapterTime(s.setAt, timeZone, "MMM d");
    const did = takenAway ? "set" : "added";
    return {
      icon: "override",
      // Without a name is placeholder copy, not yet worded by the designer:
      // whoever set it is gone.
      text: `Override on ${s.positionName} · ${did}${s.setBy ? ` by ${s.setBy},` : ""} ${day}`,
    };
  };
  const rows = (list: SourcedPermission[], takenAway = false): Row[] =>
    list.map((p) => ({
      label: p.label,
      heading: takenAway ? "Taken away" : p.heading,
      lines: p.sources.map((s) => line(s, takenAway)),
    }));
  const all = [...rows(found.permissions), ...rows(found.takenAway, true)];

  const officer = found.officerPositions;
  const who = own ? "you" : "they";
  return (
    <Page
      title={own ? "Your permissions" : `${name}'s permissions`}
      width="list"
    >
      <p className={cn("mb-4 text-fg-muted", TYPE.small)}>
        {/* Between terms is placeholder copy, not yet worded by the designer. */}
        What {who} can do {found.termName ? `in ${found.termName}` : "now"}, and
        where each comes from.
      </p>
      <Facts
        facts={[
          officer.length
            ? `Officer · ${officer.map((p) => p.name).join(", ")}, ${officer[0].groupName}`
            : "Not an officer",
          found.isAdmin ? "Admin" : "Not an admin",
          ...(found.accountType ? [`Account type · ${found.accountType}`] : []),
        ]}
      />
      {all.length === 0 ? (
        <div className="mt-4 flex flex-col items-center gap-2 rounded-md border border-border-default bg-canvas p-8 text-center">
          <KeyRound aria-hidden className="size-6 text-fg-muted" />
          <h2 className={TYPE.sectionTitle}>Nothing beyond every member</h2>
          <p className="text-fg-muted">
            {own ? "You have" : `${firstName} has`} no permissions beyond what
            every member can do.
          </p>
        </div>
      ) : (
        <SourceList rows={all} />
      )}
    </Page>
  );
}
