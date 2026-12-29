# Restore one chat

Puts one damaged chat back as it was at a time in the last 30 days. Every other chat keeps working and loses nothing.

- **Who:** anyone who can start a workflow in this repository. Kingsley approves each run on GitHub.
- **How long:** a few minutes, or more than a day for a very big chat ("Look" says so). The chat is closed to everyone meanwhile.
- **What runs:** `.github/workflows/messages-restore.yml`, which runs `scripts/messages/restore-chat.ts`.

**Tried on Cloudflare on December 29, 2026, on the previews' copy.** Opening a chat again after a restore hasn't been tried there yet.

- **It works on the free plan.** Cloudflare gave its copy from 16 minutes before the damage.
- **Look** ([run](https://github.com/aposdsu/headquarters/actions/runs/52635177381)): 300 messages in the copy, 297 there, 3 to bring back, about 6 rows to write.
- **Restore** ([run](https://github.com/aposdsu/headquarters/actions/runs/52635574943)): brought back 3 and mended none. Counted in Data Studio afterwards: all 300, numbers 1 to 300.
- **The chat stayed closed for good.** Its preview's database was already gone, and only that preview could have opened it. "The first try" now says how to avoid that.

## Before the first run

GitHub needs the environment `messages-restore`: see `docs/setup-accounts.md`, section 12, step 8. The messages service has to be deployed from a version of `main` that has this workflow.

## The first try, on the previews' copy

Cloudflare's pages don't say whether a copy from an earlier time works on the free plan. This finds out, and changes nothing.

To try a whole restore afterwards, the chat has to be one that can be opened again:

- **Use a preview of a pull request that's still open,** and finish before it merges. Each preview has a database of its own. Building that preview again wipes it, and once the pull request is closed, the next preview built for any other one deletes it.
- **Use a group chat.** The chat is opened by changing its name, and a chat between two people has none.

1. On that preview, start a group chat and send a few messages. Wait 10 minutes.
2. Copy the chat's ID: it's the last part of the address when the chat is open.
3. Run this, with that ID and a time after the messages were sent:

   ```
   gh workflow run messages-restore.yml -f do=look -f copy=previews -f chat=<id> -f time=2027-03-14T09:00:00-07:00
   ```

4. Approve it under **Actions › messages-restore**, and open the run.

- **It works** if the run is green and counts the messages you sent. Then try a whole restore (below), on the same chat.
- **It doesn't** if it's red with "Cloudflare refused to give the copy" and a reason about the plan. Then restoring one chat isn't possible, and "Take every chat back" at the end is the only way.

To damage a chat on purpose, open **Cloudflare › Durable Objects › app-messages-dev › ChapterMessages › Data Studio**, choose the object named `chapter`, and run `DELETE FROM messages WHERE chat_id = '<id>' AND n < 4`. Never do this in `app-messages`: that's the live one.

## 1. Choose the chat and the time

- **The chat's ID** is the last part of its address in HQ.
- **The time** is a few minutes before the damage, with its zone: `2027-03-14T09:00:00-07:00` is 9:00 AM in San Diego in summer, and `-08:00` is for winter. The newest writes can be missing from Cloudflare's copy for a moment, so don't choose the last few minutes.

## 2. Look

```
gh workflow run messages-restore.yml -f do=look -f copy=live -f chat=<id> -f time=<time>
```

Or **Actions › messages-restore › Run workflow**, with **Use workflow from: main** (after the switch to `staging` it starts on `staging`, which does nothing). It says how many messages are in the copy, how many are there now, how many would come back, and how many would be mended. Nothing changes. If the numbers look wrong, try another time.

It also says about how many rows a restore would write. The free plan has 100,000 a day for all of Messages, and restores may use 50,000 of them. A chat that needs more takes more than one day and stays closed until the last.

## 3. Restore

The same, with `do=restore`:

```
gh workflow run messages-restore.yml -f do=restore -f copy=live -f chat=<id> -f time=<time>
```

For previews, use `copy=previews` and add the preview's address, such as `-f hq=https://headquarters-abc.vercel.app`.

The chat is open again when the run is green and ends with "It's open again." HQ's audit log then has "Restored a chat to 9:00 AM on Mar 14". It works the same with the `messages` switch off.

**A preview that GitHub can't open** (Vercel asks for a sign-in): use `-f hq=none`. The run ends with the chat still closed. Then change the chat's name on that preview. HQ sends the chat's state with the change, and that opens it. Messages has to be on for someone there. It has to be the same preview, with its database still there ("The first try" says when it's deleted).

**A chat that needs more than a day:** the run stops, red, and says when restores may go on: midnight UTC, which is 4:00 PM in San Diego in winter and 5:00 PM in summer. Nothing goes on by itself. After that, start the same run again with the same time.

**Another time, after a restore that stopped:** once a restore has put people's places back, only the same time carries on. To use another one, open the chat as it is first (`do=open`, below), then restore it.

## Open a chat as it is

If a restore stopped and you don't want to finish it, this opens the chat with whatever is there now, the messages that earlier runs brought back included.

**People's places in the chat come back last,** so a restore that stopped partway, at the day's limit for example, usually hasn't got to them. If you open the chat then:

- Someone who deleted the chat for themselves can see the restored messages again, if the damage took their place in the chat or they deleted it after the damage. A whole restore later hides them again.
- Someone whose place was lost has no mute, pin or archive there. A later restore can't bring those back.

So finish the restore if you can. To open the chat anyway:

```
gh workflow run messages-restore.yml -f do=open -f copy=live -f chat=<id>
```

It needs no time. For previews, add the address as above. The audit log then has "Opened a chat again after a restore that stopped".

## If a run fails

The run says what happened and whether anything changed.

| It says | Do this |
|---|---|
| The copy is incomplete, or can't be opened | Nothing was changed. Choose a time a few minutes earlier or later |
| Cloudflare couldn't give the copy | Nothing was changed. Wait a few minutes and run it again |
| HQ couldn't be reached, and this run changed nothing | HQ is asked for the chat before it's closed. Check that HQ works, then run it again |
| HQ has no such chat | Nothing was changed. Check the ID, and that it's the right copy |
| HQ couldn't be reached, and the chat is still closed | The messages are back. Check that HQ works, then run it again |
| Restores have written all they may today | The chat is closed. Run it again after the time it gives, with the same time |
| The service has reached its limit for the day | All of Messages is paused. Run it again after the time it gives |
| An earlier restore, to another time, didn't finish | This run changed nothing, and the chat is still closed. Run it again with the time it gives, or open the chat as it is first (above) |
| HQ deleted the chat | It can't be restored |
| Something went wrong that this didn't expect | It's a mistake in the script or the service, and the lines under it say where, never what was being read. Run it once more with the same time. If it says the same, open the chat as it is (above), and have those lines looked at |

Running it again with the same time is always safe: it carries on, and nothing is there twice.

## What comes back

For everyone in the chat:

- Missing and damaged messages, in order, with their reactions and what they said before each edit.
- Messages sent since that time stay.
- A message deleted or removed since stays gone, even if it was then lost, and one edited since keeps its newest words.
- Nothing comes back from a deleted account, or from more than 12 months ago.
- Who's in the chat and what each person can read come from HQ. Someone who left since doesn't see its newer name or people.

For each person:

- Mute, pin and archive stay as they were just before the restore. They come from the copy only for someone whose place in the chat was lost.
- What someone deleted for themselves stays deleted for them. If the copy and the chat don't agree on how far that went, the later one counts.

**What it can't know:**

- On a message that was missing, a reaction or vote that someone took back since can return.
- A message that was edited since and then lost comes back with its earlier words.
- Photos and files that were erased don't come back: Cloudflare keeps no history of those.

## After HQ's own database goes back to an earlier day

HQ numbers what it tells the messages service, and the service ignores lower numbers. After HQ's database is restored from a backup, its numbers are lower than the ones the service holds, so the service ignores HQ.

1. Before Messages is turned back on, run this in Neon's SQL editor, on the restored database:

   ```sql
   update chats set version = version + 1000000;
   select setval('messages_member_version', nextval('messages_member_version') + 1000000);
   ```

2. Turn the `messages` switch off for everyone and on again. HQ then sends every chat and member again.
3. Chats started after that day are in the service and not in HQ. The daily check erases none of them, and its alert says how many there are. HQ can't get such a chat back yet.

## Take every chat back

Only when everything is damaged, or Cloudflare refuses to give a copy. **Every chat loses all that was sent since,** and it needs a change to the service's code.

**What comes back for everyone:** every chat is as it was at that time. Messages deleted, removed or edited since are back with their old words, and so are reactions people took back. Each person's mutes, pins, archive, read marks and what they deleted for themselves are as they were too. Nothing is left that says what changed, so tell members. Only accounts and chats deleted since can be erased again (step 4), and who's in each chat comes from HQ.

Cloudflare's own recovery does it ([its page](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#pitr-point-in-time-recovery-api)). It hasn't been tried here, so try it on the previews' copy first.

1. Turn the `messages` switch off for everyone.
2. In a pull request, add a call to `ChapterMessages` that only the restore key opens, and that runs this once:

   ```ts
   const bookmark = await this.ctx.storage.getBookmarkForTime(time);
   // Going to this one undoes it, so keep it.
   const undo = await this.ctx.storage.onNextSessionRestoreBookmark(bookmark);
   ```

   Then it gives back `undo`, and calls `this.ctx.abort()` once that's been answered. The object starts again as it was at that time.
3. Deploy it with the workflow `messages`, and call it once.
4. Accounts and chats deleted since that time are back in the service. Have HQ erase them again, in Neon's SQL editor, with that time:

   ```sql
   update outbox set done_at = null, attempts = 0, claimed_until = null
   where kind in ('messages-account-deleted', 'messages-chat-deleted')
     and done_at > '2027-03-14T09:00:00-07:00';
   ```

   It goes by when the service erased them (`done_at`), not when HQ asked (`created_at`): one asked for before that time and erased after it is back too.

5. Turn the switch on again. HQ sends every chat and member.
6. Take the call out of the code and deploy again.
