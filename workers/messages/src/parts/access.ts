import { CLOSED } from "../../../../lib/messages/contract.ts";
import {
  accessEnded,
  PASS_MS,
  type SignIn,
} from "../../../../lib/messages/sign.ts";
import { isErased } from "../erased.ts";
import type { Chapter, Part } from "../part.ts";
import { look } from "../presence.ts";
import { mayUse } from "../visible.ts";

const MINUTE = 60_000;
const CHECK_EVERY = 2 * MINUTE;
/** A tab on screen pings every 45 seconds, so one silent for longer is lost. */
const QUIET = MINUTE;
const MOST_CONNECTIONS = 10;
/** The tab isn't to blame, so it's none of the contract's reasons: it reconnects. */
export const LOST = 1001;

/**
 * Notes the next check. Its times are fixed ones, so it's noted once however
 * many tabs open, and noting it again writes nothing.
 */
const checkLater = ({ later }: Chapter) =>
  later(
    (Math.floor(Date.now() / CHECK_EVERY) + 1) * CHECK_EVERY,
    "connections",
    "",
  );

/** Whether someone's connection may open now, with room made for it if so. */
export function letIn(
  chapter: Chapter,
  { memberId, signedInAt }: SignIn,
): boolean {
  const { sql, connections, close } = chapter;
  if (!mayUse(sql, memberId)) return false;
  const endedAt = lastEnded(sql, memberId);
  if (endedAt !== null && accessEnded(signedInAt, endedAt)) return false;

  const oldestFirst = connections
    .of(memberId)
    .sort(
      (a, b) =>
        connections.attached(a).openedAt - connections.attached(b).openedAt,
    );
  const tooMany = oldestFirst.length + 1 - MOST_CONNECTIONS;
  for (const one of oldestFirst.slice(0, Math.max(tooMany, 0)))
    close(one, CLOSED.tooMany);
  checkLater(chapter);
  return true;
}

const lastEnded = (sql: SqlStorage, memberId: string) =>
  sql
    .exec<{ at: number }>("SELECT at FROM ended WHERE member_id = ?", memberId)
    .toArray()
    .at(0)?.at ?? null;

/** Closes what has been open too long and what was lost. */
function check(chapter: Chapter): void {
  const { connections, close } = chapter;
  const now = Date.now();
  for (const one of connections.all()) {
    const { signedInAt, visible } = connections.attached(one);
    if (now >= signedInAt + PASS_MS) close(one, CLOSED.signInAgain);
    else if (visible && now > connections.heardAt(one) + QUIET)
      close(one, LOST);
  }
  if (connections.all().length > 0) checkLater(chapter);
}

/** Getting in, staying in and being put out. */
export default {
  name: "access",
  steps: {
    // Not a column of `members`: access can end for someone HQ has said nothing
    // else about, and a row made for them would keep their name from being saved.
    ended: `CREATE TABLE ended (
      member_id TEXT PRIMARY KEY,
      at INTEGER NOT NULL
    ) WITHOUT ROWID`,
  },
  commands: {
    visible: (chapter, { connection }, { visible, messages }) =>
      look(chapter, connection, { visible, messages }),
  },
  calls: {
    close: ({ sql, end }, _about, { memberIds, endedAt }) => {
      // Kept until every token and pass from before it is too old anyway, with
      // an hour to spare for two clocks that differ.
      sql.exec(
        "DELETE FROM ended WHERE at < ?",
        Date.now() - PASS_MS - 60 * MINUTE,
      );
      for (const memberId of memberIds) {
        // Nothing lets them in any more, so there's nothing to keep.
        if (isErased(sql, memberId)) {
          end(memberId, endedAt);
          continue;
        }
        sql.exec(
          `INSERT INTO ended (member_id, at) VALUES (?, ?)
           ON CONFLICT DO UPDATE SET at = excluded.at WHERE excluded.at > at`,
          memberId,
          endedAt,
        );
        end(memberId, lastEnded(sql, memberId)!);
      }
      return { ok: true };
    },
  },
  due: { connections: check },
  erased: {
    member: ({ sql }, memberId) => {
      sql.exec("DELETE FROM ended WHERE member_id = ?", memberId);
    },
  },
} satisfies Part;
