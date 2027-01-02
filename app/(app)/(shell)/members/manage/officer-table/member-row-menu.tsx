"use client";

import { Ellipsis, MailCheck, Pencil, Undo2, User } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuItemText,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { TableMember } from "@/server/members/table-view";

/** The "More" menu at the end of a member's row. */
export function MemberRowMenu({
  member,
  tabIndex,
  tablet,
  edited,
  canEdit,
  self,
  onUndoRow,
  onViewProfile,
  onEditDetails,
  onMarkEmailWorking,
}: {
  member: TableMember;
  tabIndex: number;
  tablet: boolean;
  /** The row has unsaved changes. */
  edited: boolean;
  canEdit: boolean;
  /** The officer's own member id. */
  self: string;
  onUndoRow: () => void;
  onViewProfile: () => void;
  onEditDetails: () => void;
  onMarkEmailWorking: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="invisible"
          size="icon"
          tabIndex={tabIndex}
          data-control
          aria-label={`More for ${member.name}`}
        >
          <Ellipsis aria-hidden className="text-fg-muted" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {tablet && edited && (
          <DropdownMenuItem onSelect={onUndoRow}>
            <Undo2 aria-hidden />
            Undo row changes
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={onViewProfile}>
          <User aria-hidden />
          View profile
        </DropdownMenuItem>
        {!tablet && canEdit && member.id !== self && (
          <DropdownMenuItem onSelect={onEditDetails}>
            <Pencil aria-hidden />
            Edit details
          </DropdownMenuItem>
        )}
        {member.bouncedOn && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onMarkEmailWorking}>
              <MailCheck aria-hidden />
              <DropdownMenuItemText reason={`Bounced ${member.bouncedOn}`}>
                Mark email as working
              </DropdownMenuItemText>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
