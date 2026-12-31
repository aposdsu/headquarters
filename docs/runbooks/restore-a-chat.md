# Restore one chat

Puts one damaged chat back as it was at a time in the last 30 days. Every other chat keeps working and loses nothing.

- **Who:** anyone who can start a workflow in this repository. Kingsley approves each run on GitHub.
- **How long:** a few minutes, or more than a day for a very big chat ("Look" says so). The chat is closed to everyone meanwhile.
- **What runs:** `.github/workflows/messages-restore.yml`, which runs `scripts/messages/restore-chat.ts`.

**It works on Cloudflare's free plan.** Tried twice on December 29, 2026, on the previews' copy:

- **A group chat, all the way** ([run](https://github.com/aposdsu/headquarters/actions/runs/52641649033)). Three of its six messages were deleted, and two more were sent. The restore brought back the three. While the chat was closed, it said "This chat is being restored", and another chat still took messages. Changing its name opened it, with every message in order, the two newer ones included.
- **A chat between two people** ([look](https://github.com/aposdsu/headquarters/actions/runs/52635177381), [restore](https://github.com/aposdsu/headquarters/actions/runs/52635574943)). It had 300 messages, and the three that were deleted came back. It stayed closed for good, because its preview's database had been deleted.

Not tried on Cloudflare:

- **Covered by the automated tests, on a made-up database:** damaged messages (these were missing), lost reactions and votes, a run that opens the chat by itself, `do=open`, and a chat that needs more than a day.
- **Not shown anywhere yet:** a restore on the live copy, and a lost link card coming back.

## Before the first run

GitHub needs the environment `messages-restore`: see `docs/setup-accounts.md`, section 12, step 8. The messages service has to be deployed from a version of `main` that has this workflow.

## Try it on the previews' copy

Do this after a change to the restore, or to practise. The chat has to be one that can be opened again:

- **Use a preview of a pull request that stays open** until you're done, and say so in a comment there. Each preview has a database of its own. Building that preview again wipes it, and once the pull request is closed, a later preview of another one deletes it.
- **Use a group chat.** The chat is opened by changing its name, and a chat between two people has none.

1. On that preview, start two group chats and send six messages in each. Wait 10 minutes.
2. Copy the ID of the first one: it's the last part of the address when the chat is open.
3. Note the time, and damage the first chat. Open **Cloudflare › Durable Objects › app-messages-dev › ChapterMessages › Data Studio**, choose the object named `chapter`, and run `DELETE FROM messages WHERE chat_id = '<id>' AND n < 4`. Never do this in `app-messages`: that's the live one.
4. Send two more messages in each chat.
5. Restore the first chat, with a time after its first six messages and a few minutes before the damage:

   ```
   gh workflow run messages-restore.yml -f do=restore -f copy=previews -f chat=<id> -f time=2027-03-14T09:00:00-07:00 -f hq=none
   ```

6. Have it approved under **Actions › messages-restore**. It should be green and say it brought back 3 messages.
7. Open the first chat. It says "This chat is being restored". Send a message in the second one, which still works.
8. Change the first chat's name. It opens, with all eight messages in order.

If it's red with "Cloudflare refused to give the copy" and a reason about the plan, the plan has changed. Then restoring one chat isn't possible, and "Take every chat back" at the end is the only way.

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

**A preview that GitHub can't open** (Vercel asks for a sign-in): use `-f hq=none`. The run ends with the chat still closed. Then change the chat's name on that preview. HQ sends the chat's state with the change, and that opens it. Messages has to be on for someone there. It has to be the same preview, with its database still there ("Try it on the previews' copy" says when it's deleted).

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
| The app couldn't be reached, and only the app can open the chat again. This run changed nothing | The app is asked for the chat before it's closed. Check that the app works, then run it again |
| The app has no chat with that ID, so nothing could open it again. This run changed nothing | Nothing was changed. Check the ID, and that it's the right copy |
| The app couldn't be reached, or couldn't send who's in the chat, so it's still closed | The messages are back. Check that the app works, then run it again |
| Restores have written all they may today | The chat is closed. Run it again after the time it gives, with the same time |
| The service has reached its limit for the day | All of Messages is paused. Run it again after the time it gives |
| An earlier restore, to another time, didn't finish | This run changed nothing, and the chat is still closed. Run it again with the time it gives, or open the chat as it is first (above) |
| The app deleted the chat, so it can't be restored. Nothing was changed | It can't be restored |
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

HQ numbers what it tells the messages service, and the service ignores lower numbers. After HQ's database is restored from a backup, its numbers are lower than the ones the service holds.

HQ catches up by itself: when the service answers with a higher number than the one HQ sent, HQ moves its own numbers past it and sends the state again, for each chat, member and the settings. Nothing needs running in Neon.

1. Turn the `messages` switch off for everyone and on again. HQ then sends every chat and member again, and each catches up on its first send.
2. Chats started after that day are in the service and not in HQ. The daily check erases none of them, and its alert says how many there are. HQ can't get such a chat back yet.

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
