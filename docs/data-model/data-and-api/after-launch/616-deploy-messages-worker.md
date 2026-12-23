# HQ's data model: Data and API: #616 Deploy the messages service (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #616 Deploy the messages service (switch `messages`)

- **HQ tables:** none.
- **GitHub environment `messages-live`,** usable only from `main`: `CLOUDFLARE_DEPLOY_TOKEN` (one permission, Workers Scripts: Edit, which newer Cloudflare screens call Workers: Admin, for this account only), `MESSAGES_SECRET`, `MESSAGES_SECRET_DEV`. The account id is the repository secret `R2_ACCOUNT_ID`, already there.
- **The job** sends each Worker its secret from there, so nobody types one into Cloudflare.
- **Vercel:** `MESSAGES_URL` and `MESSAGES_SECRET`, for Production and for Preview.
- **R2:** two private buckets, `app-messages-files` and `app-messages-files-dev`, bound as `FILES`. A Worker's deploy needs no R2 permission for that.
- HQ in production sends the Worker its own address, the app's name and the space limit in `PUT /v1/settings` (built), so the Worker has no other settings. Previews don't send an address, so their copy sends no push.
- **Files and areas:** `.github/workflows/messages.yml`, `workers/messages/wrangler.jsonc`, `docs/setup-accounts.md`, `docs/accounts.md`, `CLAUDE.md`, `.env.example`.
