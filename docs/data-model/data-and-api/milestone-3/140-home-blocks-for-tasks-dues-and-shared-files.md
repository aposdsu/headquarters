# HQ's data model: Data and API: #140 Home blocks for tasks, dues and shared files (switch `home-page`)

Part of [HQ's data model](../../../data-model.md).

#### #140 Home blocks for tasks, dues and shared files (switch `home-page`)

- **Tables read:** `tasks`, `task_completions`, the member balance tables, `shared_files`.
- **Tables added:** none.
- **Server functions:** none.
- **Queries:** `listOwnTasks` (open ones, with due dates), `getWhatIOwe` (`server/dues.ts`), `listSharedFiles` newest first (with its optional limit), each as a block in `homeBlocks`.
- **Routes:** `/`.
