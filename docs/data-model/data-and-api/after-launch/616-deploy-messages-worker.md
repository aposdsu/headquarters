# HQ's data model: Data and API: #616 Deploy the messages service (switch `messages`)

Part of [HQ's data model](../../../data-model.md). The tables are described in [Messages](../../messages.md).

#### #616 Deploy the messages service (switch `messages`)

- **HQ tables:** none.
- **GitHub secrets:** `CLOUDFLARE_DEPLOY_TOKEN` (Workers Scripts: Edit, that account only), `CLOUDFLARE_ACCOUNT_ID`.
- **Worker secrets, each copy its own:** `MESSAGES_TOKEN_SECRET`, `MESSAGES_CALL_SECRET`. Production's also has `HQ_URL` (not secret), where it asks HQ to send a push.
- **Vercel:** `MESSAGES_URL` and the same two secrets, for production and for previews.
