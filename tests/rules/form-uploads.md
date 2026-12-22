# File upload questions

- Uploaded files (`acceptance/form-uploads*`): a test that expects a file gone checks both its `stored_files` record (kept, marked deleted) and its object, running the queued work first except after the daily sweep, because a record without its object, or the other way round, is the bug.
