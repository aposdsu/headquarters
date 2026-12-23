# HQ's data model: Data and API: #new-2 Prove one object can carry the whole chapter, and find out how the free limits count (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #new-2 Prove one object can carry the whole chapter, and find out how the free limits count (switch `messages`)

- **HQ tables:** none.
- **Workflow:** `.github/workflows/messages-load-test.yml`, `workflow_dispatch`, only from `main`, in the environment `messages-live`. It makes its own random secret for the run.
- **GitHub:** `CLOUDFLARE_DEPLOY_TOKEN` (environment `messages-live`), `R2_ACCOUNT_ID` (already a repository secret: it's the Cloudflare account's id).
- **Rows it uses:** about 25,000 for one run, a quarter of a day.
- **Files and areas:** `workers/messages/load/`, `.github/workflows/messages-load-test.yml`, `docs/adr/0001-private-messages-on-durable-objects.md`.
