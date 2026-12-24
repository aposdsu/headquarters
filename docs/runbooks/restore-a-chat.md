# Restore one chat

Puts one damaged chat back as it was at a time in the last 30 days. Every other chat keeps working and loses nothing.

- **Who:** anyone who can start a workflow in this repository. Kingsley approves each run on GitHub.
- **How long:** a few minutes. The chat is closed to everyone meanwhile.
- **What runs:** `.github/workflows/messages-restore.yml`, which runs `scripts/messages/restore-chat.ts`.

**Not tried on Cloudflare yet.** Nothing was online when this was written. Do "The first try" below before private messages are turned on, and write the result here.

## Before the first run

GitHub needs the environment `messages-restore`: see `docs/setup-accounts.md`, section 2, step 10. The messages service has to be deployed from a version of `main` that has this workflow.

## The first try, on the previews' copy

Cloudflare's pages don't say whether a copy from an earlier time works on the free plan. This finds out, and changes nothing:

1. On a preview, start a chat and send a few messages. Wait 10 minutes.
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

Or **Actions › messages-restore › Run workflow**. It says how many messages are in the copy, how many are there now, how many would come back, and how many would be mended. Nothing changes. If the numbers look wrong, try another time.

## 3. Restore

The same, with `do=restore`:

```
gh workflow run messages-restore.yml -f do=restore -f copy=live -f chat=<id> -f time=<time>
```

For previews, use `copy=previews` and add the preview's address, such as `-f hq=https://headquarters-abc.vercel.app`.

The chat is open again when the run is green and ends with "It's open again." HQ's audit log then has "Restored a chat to 9:00 AM on Mar 14". It works the same with the `messages` switch off.

**A preview that GitHub can't open** (Vercel asks for a sign-in): use `-f hq=none`. The run ends with the chat still closed. Then change the chat's name on that preview. HQ sends the chat's state with the change, and that opens it. Messages has to be on for someone there.

## If a run fails

The run says what happened and whether anything changed.

| It says | Do this |
|---|---|
| The copy is incomplete, or can't be opened | Nothing was changed. Choose a time a few minutes earlier or later |
| Cloudflare couldn't give the copy | Nothing was changed. Wait a few minutes and run it again |
| HQ couldn't be reached | The messages are back and the chat is closed. Check that HQ works, then run it again |
| The service has reached its limit for the day | Run it again after the time it gives. Putting back a message uses 2 or more of the 100,000 writes the free plan has in a day |
| HQ deleted the chat | It can't be restored |

Running it again with the same time is always safe: it carries on, and nothing is there twice.

## What comes back

- Missing and damaged messages, in order, with their reactions and what they said before each edit.
- Messages sent since that time stay.
- A message deleted or removed since stays gone, and one edited since keeps its newest words.
- Nothing comes back from a deleted account, or from more than 12 months ago.
- Each person's own settings for the chat stay as they are. Who's in the chat and what each person can read come from HQ.

**What it can't know:**

- On a message that was missing, a reaction or vote that someone took back since can return.
- A message that was edited since and then lost comes back with its earlier words.
- A message that was deleted since and then lost stays deleted only for 14 days after it was deleted. After that nothing is left that says so, so restore soon after the damage.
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

Only when everything is damaged, or Cloudflare refuses to give a copy. **Every chat loses all that was sent since,** and it needs a change to the service's code. Cloudflare's own recovery does it ([its page](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/#pitr-point-in-time-recovery-api)). It hasn't been tried here, so try it on the previews' copy first.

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
     and created_at > '2027-03-14T09:00:00-07:00';
   ```

5. Turn the switch on again. HQ sends every chat and member.
6. Take the call out of the code and deploy again.
