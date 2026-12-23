# CI checks

- A new folder under `app/` goes into `.github/e2e-map.json` with the features whose specs cover it, or a pull request that changes it doesn't run them before the merge queue.
- A shared file outside `app/` that pages all over the app use, or a server file that many specs import, can go into the map by its own path, with the few features that test it most directly, because listing or importing everything that uses it picks more specs than a pull request's runners can finish.
- A map entry names only the features whose specs open what's in it, because each feature it names makes all of them count for less when the runners can't take every spec.
- A test known to be flaky is tagged `@quarantine` (`{ tag: "@quarantine" }`), with a ticket to fix it: it still runs and is listed in the job summary when it fails, but no longer fails the run, so it protects nothing until the tag comes off.
- What a pull request says about itself (its text, title, number, branch and labels) never goes into a workflow's `run:` as `${{ }}`, because anyone can write it and the shell would run it; a script reads it from the environment or from GitHub and takes only what it needs, such as a plain number.
- A green run that ran no browser spec says so in a job's name, whatever the reason, because `ci` passes either way and a pass without a word reads as tested.
- A token in the job that picks the specs goes only to a step of its own, with the script that reads GitHub and nothing else, because anything else in the same step or job, the pull request's own code and packages included, could read it.
