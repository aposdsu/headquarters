# CI checks

- A new folder under `app/` goes into `.github/e2e-map.json` with the features whose specs cover it, or a pull request that changes it doesn't run them before the merge queue.
- A shared file outside `app/` that pages all over the app use can go into the map by its own path, with the few features that test it most directly, because listing every page that uses it would pick more specs than a pull request's runners can finish.
- A test known to be flaky is tagged `@quarantine` (`{ tag: "@quarantine" }`), with a ticket to fix it: it still runs and is listed in the job summary when it fails, but no longer fails the run, so it protects nothing until the tag comes off.
