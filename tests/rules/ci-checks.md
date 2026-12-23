# CI checks

- A new page folder goes into `.github/e2e-map.json` with the features whose specs cover it, or a change to it runs every spec; a feature left out of an entry can be missed until the nightly run.
- A spec that reaches a page only by clicking goes into that page's line in the map, because nothing in its code says it opens it, so a change there would pass without running it.
- A file no page imports that can change what a browser shows goes into the map by its own path, or into `scripts/change-reach.ts` when it shapes every page, because a file neither can place runs every spec.
- A map entry names only the features whose specs open what's in it, because each feature it names makes all of them count for less when the runners can't take every spec.
- A test known to be flaky is tagged `@quarantine` (`{ tag: "@quarantine" }`), with a ticket to fix it: it still runs and is listed in the job summary when it fails, but no longer fails the run, so it protects nothing until the tag comes off.
- What a pull request says about itself (its text, title, number, branch and labels) never goes into a workflow's `run:` as `${{ }}`, because anyone can write it and the shell would run it; a script reads it from the environment or from GitHub and takes only what it needs, such as a plain number.
- A green run that ran no browser spec says so in a job's name, whatever the reason, because `ci` passes either way and a pass without a word reads as tested.
- A token in the job that picks the specs goes only to a step of its own, with the script that reads GitHub and nothing else, because anything else in the same step or job, the pull request's own code and packages included, could read it.
