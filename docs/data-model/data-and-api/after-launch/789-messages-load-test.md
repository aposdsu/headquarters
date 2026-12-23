# HQ's data model: Data and API: #789 Prove one object can carry the whole chapter, and find out how the free limits count (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #789 Prove one object can carry the whole chapter, and find out how the free limits count (switch `messages`)

- **HQ tables:** none.
- **Workflow:** `.github/workflows/messages-load-test.yml`, `workflow_dispatch`, only from `main`, in the environment `messages-live`. It makes its own random secret for the run.
- **GitHub:** `CLOUDFLARE_DEPLOY_TOKEN` (environment `messages-live`), `R2_ACCOUNT_ID` (already a repository secret: it's the Cloudflare account's id).
- **Rows it uses:** about 65,000 for one run, of the 100,000 a day the free plan allows: 25,000 for the messages and reading, and 40,000 to put in the 20,000 messages it searches. So one run a day. The part that looks for the limits uses up a whole day.
- **Columns added:** `seats.after_n` and `seats.up_to_n`, the numbers around all that someone can read, so a query never goes through what was said before they came or since they went.
- **Read up to:** sending a message from the tab that has its chat open also marks the chat read up to it. That writes a third row only when something was unread, in place of the one the tab would write by saying it had read them.
- **Removing the copy:** a deploy that says both classes are deleted, which is how Cloudflare deletes what they stored, then the Worker itself, then a check with Cloudflare that both are gone.
- **Files and areas:** `workers/messages/load/`, `.github/workflows/messages-load-test.yml`, `docs/adr/0001-private-messages-on-durable-objects.md`.
