# People import

- Spreadsheet import: the tests (`acceptance/people-import*`) use only the file's name and email columns on the server (the browser reads the file and sends nothing else), and prove HQ keeps nothing from the file by searching every table for a spare column's value (`tablesHolding` in `acceptance/people-import-helpers.ts`). Invitations for imported people go out in outbox rows of kind `invite-email-batch`, at most 25 each; a person imported without an email has no outbox row until an email is added.
