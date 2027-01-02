import type { StepsOf } from "./steps.ts";

/**
 * The tables every part shares. WITHOUT ROWID keeps a row and its key as one
 * write: rows written are what the free plan runs out of first.
 */
export const tables: StepsOf = {
  name: "shared",
  steps: {
    members: `CREATE TABLE members (
      id TEXT PRIMARY KEY,
      version INTEGER NOT NULL,
      name TEXT NOT NULL,
      may_use INTEGER NOT NULL,
      may_send INTEGER NOT NULL,
      show_seen INTEGER NOT NULL,
      show_online INTEGER NOT NULL,
      blocked TEXT NOT NULL,
      devices TEXT NOT NULL,
      push INTEGER NOT NULL
    ) WITHOUT ROWID`,
    chats: `CREATE TABLE chats (
      id TEXT PRIMARY KEY,
      version INTEGER NOT NULL,
      kind TEXT NOT NULL,
      name TEXT,
      description TEXT,
      photo TEXT,
      takes_messages INTEGER NOT NULL,
      everyone INTEGER NOT NULL,
      event TEXT,
      settings TEXT,
      read_only TEXT,
      size INTEGER NOT NULL
    ) WITHOUT ROWID`,
    seats: `CREATE TABLE seats (
      member_id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      here INTEGER NOT NULL,
      admin INTEGER NOT NULL,
      lets TEXT NOT NULL,
      left_how TEXT,
      gone TEXT,
      periods TEXT NOT NULL,
      PRIMARY KEY (member_id, chat_id)
    ) WITHOUT ROWID;
    CREATE INDEX seats_by_chat ON seats (chat_id, here)`,
    messages: `CREATE TABLE messages (
      chat_id TEXT NOT NULL,
      n INTEGER NOT NULL,
      id TEXT NOT NULL,
      kind TEXT NOT NULL,
      sender_id TEXT,
      text TEXT,
      sent_at INTEGER NOT NULL,
      edited_at INTEGER,
      deleted_at INTEGER,
      removed_at INTEGER,
      line TEXT,
      reply_to TEXT,
      mentions TEXT,
      card TEXT,
      poll TEXT,
      silent INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (chat_id, n)
    ) WITHOUT ROWID;
    CREATE UNIQUE INDEX messages_by_id ON messages (id)`,
    due: `CREATE TABLE due (
      at INTEGER NOT NULL,
      kind TEXT NOT NULL,
      what TEXT NOT NULL,
      tries INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (at, kind, what)
    ) WITHOUT ROWID`,
    settings: `CREATE TABLE settings (
      one INTEGER PRIMARY KEY CHECK (one = 1),
      version INTEGER NOT NULL,
      app_url TEXT,
      app_name TEXT,
      space_bytes INTEGER,
      posthog TEXT
    )`,
    // Written only when a chat's newest message is erased, so it costs nothing
    // on every other day, and whatever erases one can't forget it.
    "erased-number": `ALTER TABLE chats ADD COLUMN erased_n INTEGER NOT NULL DEFAULT 0;
    CREATE TRIGGER messages_erased AFTER DELETE ON messages
    WHEN NOT EXISTS (
      SELECT 1 FROM messages WHERE chat_id = OLD.chat_id AND n > OLD.n
    )
    BEGIN
      UPDATE chats SET erased_n = OLD.n
      WHERE id = OLD.chat_id AND erased_n < OLD.n;
    END`,
    // How far each person has read, and how the chat looked to someone who's
    // out of it when they went.
    "read-and-kept": `ALTER TABLE seats ADD COLUMN read_n INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE seats ADD COLUMN kept TEXT`,
    // The numbers around all that someone may read, so a query for them never
    // goes through what was said before they came or since they went.
    bounds: `ALTER TABLE seats ADD COLUMN after_n INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE seats ADD COLUMN up_to_n INTEGER`,
    // Whether anyone has ever written in a chat is seen from its messages, so
    // it's kept only when one is erased.
    "started-and-written": `ALTER TABLE chats ADD COLUMN started_by TEXT;
    ALTER TABLE chats ADD COLUMN written INTEGER NOT NULL DEFAULT 0;
    CREATE TRIGGER messages_written AFTER DELETE ON messages
    WHEN OLD.kind = 'message'
    BEGIN
      UPDATE chats SET written = 1 WHERE id = OLD.chat_id AND written = 0;
    END`,
    // The people in a chat as one row, because opening it would otherwise read
    // two for each of them. Whatever changes one of them clears it, so no code
    // can forget to, and it's made again when it's next needed.
    "saved-people": `ALTER TABLE chats ADD COLUMN people TEXT;
    CREATE TRIGGER people_named AFTER UPDATE OF name ON members
    WHEN OLD.name <> NEW.name
    BEGIN
      UPDATE chats SET people = NULL WHERE people IS NOT NULL
        AND id IN (SELECT chat_id FROM seats WHERE member_id = NEW.id);
    END;
    CREATE TRIGGER people_erased AFTER DELETE ON members
    BEGIN
      UPDATE chats SET people = NULL WHERE people IS NOT NULL
        AND id IN (SELECT chat_id FROM seats WHERE member_id = OLD.id);
    END;
    CREATE TRIGGER people_came AFTER INSERT ON seats
    BEGIN
      UPDATE chats SET people = NULL
      WHERE id = NEW.chat_id AND people IS NOT NULL;
    END;
    CREATE TRIGGER people_changed AFTER UPDATE OF here, admin, gone ON seats
    WHEN OLD.here <> NEW.here OR OLD.admin <> NEW.admin
      OR OLD.gone IS NOT NEW.gone
    BEGIN
      UPDATE chats SET people = NULL
      WHERE id = NEW.chat_id AND people IS NOT NULL;
    END;
    CREATE TRIGGER people_went AFTER DELETE ON seats
    BEGIN
      UPDATE chats SET people = NULL
      WHERE id = OLD.chat_id AND people IS NOT NULL;
    END`,
    // What each person did to a chat on their own list. The times and numbers
    // are compared when they matter, so nothing runs when a mute ends and a new
    // message writes nothing for an archived chat.
    arranged: `ALTER TABLE seats ADD COLUMN pinned_at INTEGER;
    ALTER TABLE seats ADD COLUMN muted_until INTEGER;
    ALTER TABLE seats ADD COLUMN mentions_through INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE seats ADD COLUMN archived_n INTEGER;
    ALTER TABLE seats ADD COLUMN cleared_n INTEGER;
    ALTER TABLE seats ADD COLUMN marked_unread INTEGER NOT NULL DEFAULT 0`,
    // When each person was last pushed about a chat, how many times since they
    // last read it, and up to where they've been emailed about it; before when
    // a chat isn't looked at again for pushes; and the devices in a member's
    // last state that no longer take any.
    pushed: `ALTER TABLE seats ADD COLUMN pushed_at INTEGER;
    ALTER TABLE seats ADD COLUMN push_step INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE seats ADD COLUMN emailed_n INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE chats ADD COLUMN push_after INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE members ADD COLUMN gone_devices TEXT NOT NULL DEFAULT '[]'`,
    // When each kind of failure was last told of, so sleep doesn't start its
    // wait again.
    "told-failures": `ALTER TABLE settings ADD COLUMN told TEXT NOT NULL DEFAULT '{}'`,
    // What a preview's sign-in wants to hear when the service calls the app.
    "app-bypass": `ALTER TABLE settings ADD COLUMN app_bypass TEXT`,
  },
};
