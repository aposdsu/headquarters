# Where code goes and how files are named

Read this before adding a file. Search for an existing helper before writing one: a helper nobody can find gets written again.

## Layers

| Folder | Holds | May import |
| --- | --- | --- |
| `app/` | Routes and screens. No business rules; they call actions. | `components/`, `lib/`, `server/` (from server components and actions only) |
| `components/` | UI that two or more areas use. `components/ui/` holds shadcn-shaped parts. | `lib/` |
| `lib/` | Code that runs in the browser and on the server. | Nothing from `server/` |
| `server/` | Code that reads the database or secrets. Never sent to the browser. | `lib/` |
| `tests/` | Integration, browser, screenshot and acceptance tests, and `tests/support/`. | Anything |

A component used by one area stays in that area's folder. The moment a second area needs it, move it to `components/` (or `components/ui/`).

## Use these first

- `lib/money.ts`: amounts and their formatting.
- `lib/counted-words.ts`: "1 member", "2 members".
- `UnderlineTabs` (`components/ui/underline-tabs.tsx`): tabs.
- `Field` (`components/ui/field.tsx`): a labelled form field.
- `FailedFlash`: the message shown when an action fails.

## No `src/` folder

The app, shared code and config sit at the root. Keep the root short: a file goes there only if a tool requires it to be there.

## Inside `app/`

- A folder that is a route is named after its address.
- Every other folder starts with `_` (for example `_parts/`, `_shell/`). Next.js treats `_` folders as private, so a stray `page.tsx` can't quietly create an address.
- Route groups (`(app)`, `(shell)`) stay where they are. Each has a reason: `(app)` keeps public pages static, `(shell)` keeps one shell between signed-in pages.
- An area's own components live in that area's `_parts/`.

## Inside `server/`

- Grouped by feature: `server/<feature>/`, one level deep. Don't nest further; split the files instead.
- Shared infrastructure stays shared, at the top or in its own folder: the database (`server/db/`), the core of permissions, email sending, jobs and storage.
- Name a feature the same in every layer (the route, the component folder, the server folder and the tests).
- Server code is marked `server-only` where it touches the database or secrets.
- Areas move to feature folders one at a time, in quiet windows, together with that area's file splits. Don't move an area that another branch has open.

## File names

- **Descriptive kebab-case.** A name says what the file does, clear to someone new to the code. Components inside are PascalCase.
- **Named after its main export.** `MonthView` is in `month-view.tsx`; `useCalendarSize` is in `use-calendar-size.ts`.
- **Consistent type suffixes:** `-dialog`, `-section`, `-view`, `-form`, `-table`, `-list`, `-fields`.
- **No generic names:** never `helpers.ts`, `utils.ts`, `misc.ts`, `common.ts`, or a bare `parts.tsx`. Name the file for what is in it.
- **Hooks** start with `use-` and match the hook.
- **Abbreviations** are written as words (`csv-export.ts`).
- **Folders group by feature,** not by type: no `components/`, `hooks/` or `services/` folder inside a feature. Keep folders shallow.
- **Next.js reserved names** (`page`, `layout`, `route`, `loading`, `error`) stay as they are.
- **One feature, one name** in every layer; no two names one letter apart (`calendar` and `calendars`, `event` and `events`) for different things.
- **No `<folder>/read.ts`.** Name a file for what it reads (`event-rows.ts`), not the verb alone.
- **Server Action files:** one file per feature in `server/actions/`, or one folder per feature when it is split, with a file per action or group named for the verb (`create-event.ts`, `cancel-and-delete.ts`). Each file keeps one prefix for its audit entries and permissions.
- **Cookie and storage keys** are kebab-case (`events-show`), written once as a named constant beside the code that reads and writes them.
- A stand-in service is called a "fake" everywhere (`fake-push-services.ts`), never "mock", "stub" or "dummy".

## Tests

- **Unit tests** sit next to their code and share its base name (`month-view.test.ts`).
- **Integration and browser tests** go in a `tests/` subfolder by area.
- **Screenshot tests** are split by component group.
- **No snapshot tests.**
