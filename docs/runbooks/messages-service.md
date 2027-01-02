# Put the messages service online, take it back, and replace its password

Private messages run in a program of their own at Cloudflare, called a Worker. There are two copies: `app-messages` for members, and `app-messages-dev` for previews and the dev site. This guide is for whoever looks after them, and needs no knowledge of Cloudflare. Everything here is done from GitHub and Vercel.

- **Who:** someone who can run a workflow in this repository. Replacing the password also takes an admin of the repository, the Vercel project and the chapter's password manager.
- **What runs:** `.github/workflows/messages.yml`, which runs `scripts/messages-live.ts`.
- **Passwords and keys:** only the person who looks after the accounts types them, straight into GitHub or Vercel. Never put one in a chat, a ticket or a file.

**Not tried on Cloudflare yet.** Nothing was online when this was written (December 24, 2026). Write down what the first time showed, at the end.

- [The first time](#the-first-time)
- [After that, by itself](#after-that-by-itself)
- [Go back to the version before](#go-back-to-the-version-before)
- [Replace the shared password](#replace-the-shared-password)
- [Which copy a site uses](#which-copy-a-site-uses)
- [If a run is red](#if-a-run-is-red)

## The first time

First do "Needed to go online" in [Setting up accounts, section 12](../setup-accounts.md#12-private-messages-in-one-sitting). None of this turns Messages on for members: the `messages` switch in HQ does, and it should stay off until these steps have worked.

1. **Run the load test.** It plays a whole chapter against a copy it makes and removes again.
   1. Open [**Actions › messages-load-test**](https://github.com/aposdsu/headquarters/actions/workflows/messages-load-test.yml) and click **Run workflow**.
   2. Leave the branch on `main` and the first box on **load**, leave the last box empty, and click the green **Run workflow**.
   3. Wait for the green check, 40 minutes at most. It uses about two thirds of the day's free allowance, so run it once a day at most. The allowance starts over at 4:00 PM in San Diego in winter and 5:00 PM in summer.
2. **Put both copies online.**
   1. Open [**Actions › messages**](https://github.com/aposdsu/headquarters/actions/workflows/messages.yml) and click **Run workflow**.
   2. Leave the branch on `main` and the first box on **deploy**, and click the green **Run workflow**.
   3. Open the run. Its **Summary** should say "`app-messages-dev` is online" and "`app-messages` is online", each with its address. If it says **Nothing was deployed**, it lists what's still missing: finish that and run it again.
3. **Look for yourself.** Add `/v1/status` to each address and open it. Each shows a short line with `"ok":true`.
4. **Try it on a preview.** Have a preview built, sign in as two made-up people in two browsers, and send messages both ways.
5. **Update the previews' copy while they're connected.** Keep both chats open, run step 2 again, and keep sending. Every message should arrive once, even if "Reconnecting…" shows for a moment.
6. **Practise going back,** with `go-back-previews` (below), and send another message.

## After that, by itself

Every merge to `main` that changes `workers/messages/`, `lib/messages/` or `lib/links/` starts the same run: the previews' copy first, then a call to see that it works, then the live copy. Other merges don't. (After the switch to `staging`, a merge there changes only the previews' copy, and the live copy is deployed when the version moves to `main`: [the dev site](../adr/0022-a-dev-site-before-the-live-site.md). Run this workflow from `main` then, with **Use workflow from: main** or `--ref main`.) Runs wait for each other, and none is stopped halfway.

- **If the previews' copy doesn't work,** the live copy isn't touched.
- **While `DEV_SITE` is `hold`,** a merge to `main` changes only the previews' copy, and the run says so (after the switch, holding stops `main` moving, so nothing reaches the live copy by itself).
- **The live site and the live copy don't wait for each other,** so either can be newer for a while. That's safe as long as every change follows the two rules in [the decision](../adr/0001-private-messages-on-durable-objects.md#running-it).
- **If a run fails,** an issue on GitHub called "The messages service wasn't put online" opens, or gets a comment if it's open already. The next deploy of the live copy that works closes it.
- **To deploy again, start a new run:** **Run workflow**, with **deploy**. Don't use **Re-run jobs** on an old run. If `main` has a newer version of the service, it deploys nothing and says so. If it doesn't, it deploys that run's version again, even one you've just gone back from.

## Go back to the version before

**If members are affected,** first turn Messages off: in HQ, open **Feature switches**, pick `messages`, choose **Off**, press **Save changes**, then **Turn off**. It takes about a minute and deletes nothing.

Then one command, with nothing to install and no key on your computer:

```
gh workflow run messages.yml --ref main -f do=go-back
```

Or on the web or a phone: [**Actions › messages**](https://github.com/aposdsu/headquarters/actions/workflows/messages.yml) › **Run workflow** › **Use workflow from: main** › **go-back** › the green **Run workflow**.

1. Open the run and wait for the green check. The **Summary** says which version it left and which one is running.
2. **Undo the change before anything else that changes the service is merged.** The next such merge deploys it again, with the fault still in it. If you can't undo it right away, tell everyone not to merge changes to Messages.
3. Check Messages, then turn the switch back on.

Good to know:

- Only the code goes back. Stored messages and files stay as they are.
- Going back twice brings the bad version back. **Re-run jobs** on a go-back is refused for that reason. To go back further, add `-f version=<ID>`, or fill in the **version** box. The run's log lists the versions. So does Cloudflare, under [**Workers & Pages**](https://dash.cloudflare.com/?to=/:account/workers-and-pages) › **app-messages** › **Deployments**.
- It can't go back past a change that adds, renames or deletes an object class. CI makes such a change land on its own. After one, undo the code on `main` and let it deploy.
- An older version comes back with the password it was deployed with. If the password has been replaced since, the run is red: undo the code on `main` and let it deploy.
- `go-back-previews` does the same for the previews' copy.

## Replace the shared password

HQ and each copy of the service share a password. Live and previews each have their own, and it has two names, because GitHub keeps both in one place:

| | In GitHub, environment `messages-live` | In Vercel |
|---|---|---|
| Live | `MESSAGES_SECRET` | `MESSAGES_SECRET`, for **Production** |
| Previews and the dev site | `MESSAGES_SECRET_DEV` | `MESSAGES_SECRET`, for **Preview** |

Three things you'll do several times:

- **Save it in GitHub.** Open [**Settings › Environments**](https://github.com/aposdsu/headquarters/settings/environments) › **messages-live**. Under **Environment secrets**, click **Add environment secret**, or the pencil beside one that's there. Paste the value and save.
- **Save it in Vercel.** Open the project's [**Environment Variables**](https://vercel.com/kingsley-ramos-projects/headquarters/settings/environment-variables). To add one, type the name, paste the value, choose the environment, keep the type **Secret**, and click **Save**. To change one, choose **Edit** from its three-dot menu. Check that it's the entry for the right environment.
- **Put it to use.** In GitHub, run **Actions › messages** with **Use workflow from: main** and **deploy**, and wait for the green check. Then in Vercel, open **Deployments**, find the newest one marked **Production**, and choose **Redeploy** from its three-dot menu. Wait until it says **Ready**.

### The live one, with members using messages

This takes about 30 minutes, and 10 more a day later. In between, both sides accept the old and the new value, so nobody notices. **Finish each step, "put it to use" included, before the next one.**

Before you start, find the old value in the password manager: neither GitHub nor Vercel can show it. Make the new one with `openssl rand -base64 32` in Git Bash or a Mac's Terminal, and save it in the password manager, marked "new".

**Merge nothing that changes Messages until step 2 is done.** Such a merge deploys whatever is saved at that moment. The order within each step is there in case one slips through.

1. **Both sides learn the new value.** Save the **new** value as `MESSAGES_SECRET_NEXT` in GitHub, and as `MESSAGES_SECRET_NEXT` for **Production** in Vercel. Put it to use: GitHub first, then Vercel.
2. **Swap them,** one place at a time:
   1. In GitHub, set `MESSAGES_SECRET_NEXT` to the **old** value **first**, and then `MESSAGES_SECRET` to the **new** one. The other way round, a deploy between the two would know only the new value, and lock everyone out.
   2. Run **messages** with **deploy**, and wait for the green check.
   3. In Vercel, for **Production**, it's the other way round: set `MESSAGES_SECRET` to the **new** value first, and then `MESSAGES_SECRET_NEXT` to the **old** one. From here on the service signs with the new value, so the site must know it at every moment.
   4. Redeploy in Vercel, and wait until it says **Ready**.
   5. If there's an environment `messages-restore`, set its `MESSAGES_SECRET` to the new value too.
3. **A day later, forget the old one.** Delete `MESSAGES_SECRET_NEXT` in GitHub and in Vercel, and put it to use. The deploy also takes it off the Worker. Then delete the old value from the password manager.

The day is there because connections last up to 12 hours and links to photos up to 24. If the old value leaked, don't wait: do step 3 at once. It still works for whoever has it until then, and open chats only reconnect.

**Check it:** each run of **messages** calls the service with the new value and is red if that's refused. Afterwards, send a message on the live site.

### The previews' one, or before members use messages

One step, with a few minutes in which previews can't connect: save a new value as `MESSAGES_SECRET_DEV` in GitHub and as `MESSAGES_SECRET` for **Preview** in Vercel, and in `messages-restore` if it exists. Run **messages** from `main` with **deploy**. Previews built from then on use it, and so does the dev site after the next merge.

For the live one before launch, the same with `MESSAGES_SECRET` and **Production**, and a redeploy in Vercel.

## Which copy a site uses

| Site | `MESSAGES_URL` in Vercel | Copy |
|---|---|---|
| The live site | **Production**: `https://app-messages.aposdsu.workers.dev` | `app-messages` |
| Every preview, whatever its address | **Preview**: `https://app-messages-dev.aposdsu.workers.dev` | `app-messages-dev` |
| The dev site | The same **Preview** value: to Vercel it's a preview, built from `staging` | `app-messages-dev` |

Three things keep a preview away from members' messages:

- **HQ won't use the wrong copy.** Only the live site takes the live address, and the live site won't take the previews'. With the wrong one, Messages acts as if it had no service: a preview shows made-up chats that don't reach anyone else.
- **The passwords differ,** so the live copy refuses a preview's calls. The deploy stops if the two are the same.
- **Each copy has its own messages and its own files bucket.**

A preview tells the service its own address, and Vercel's key for getting past its sign-in (`VERCEL_AUTOMATION_BYPASS_SECRET`, which Vercel gives each deployment), each time someone connects, so a new preview needs no setting and the service's call back gets through. The service then calls the preview that was connected to last. A push reaches a phone only from a preview that has a real push key of its own and no mocks; the dev site runs on mocks, so its pushes stay inside the app. The live site never sends the key.

All previews and the dev site share `app-messages-dev`, and both copies share the day's free allowance.

## If a run is red

Open the run and read the red lines at the top. "Run it again" below always means a new run, with **Run workflow**, not **Re-run jobs**.

| It says | Do this |
|---|---|
| Cloudflare answered 401 or 403 | The key `CLOUDFLARE_DEPLOY_TOKEN` is wrong, expired or deleted. Make a new one: [how](../environment-variables.md#private-messages-cloudflare-workers) |
| `app-messages` wasn't changed | The old version is still running. Cloudflare's reason is above that line. Fix it on `main`, or run it again with **deploy** |
| The new version is online and doesn't work | For `app-messages`, go back (above). For `app-messages-dev`, the live copy wasn't touched: fix it on `main` |
| Missing from the GitHub environment | Someone deleted a key after the service was online. Put it back from the password manager |
| Cloudflare or GitHub didn't answer | Wait a few minutes and run it again |

**A run that's green but says "Nothing was deployed"** means one of two things, and says which: the setup isn't finished, and it lists what's missing, or `main` has a newer version of the service than that run. Once the live copy has been online, a missing key is red.

## Practised

| Date | What was learned |
|---|---|
| Not yet | Button names come from Cloudflare's, GitHub's and Vercel's documentation, read December 24, 2026. |
