---
change: fix-gitignore-tracked-dirs
date: 2026-12-25T18:04:58Z
---

# fix-gitignore-tracked-dirs

## Context
Install and update leave out of `.gitignore` any entry whose path git tracks, so nothing the project commits is
hidden. The check asked git only about literal paths: every entry with a glob character was skipped first. The two
entries for specs are globs (`sdds/*`, `openspec/*`, each followed by `!<dir>/.gitkeep`), so they were added even
when the project commits its specs. Files already tracked stayed visible, but a new spec did not show in
`git status`, and nothing told the user (#10).

## Decision
Invariant: no entry the kernel adds hides new files of a directory whose content the project commits.

- An entry ending in `/*`, with no other glob, is checked as its directory. Other globs (`*.clckernel-new`) are added
  as before: they name kernel artifacts, not a project directory.
- `<dir>/.gitkeep` is not content. The kernel writes and un-ignores `sdds/.gitkeep`, so a project that commits only
  that file keeps its specs local.
- When `<dir>/*` is left out, `!<dir>/.gitkeep` is left out too, since it would negate nothing. Only `<dir>/*` is
  reported in `trackedNotIgnored`.
- Lines already in `.gitignore` belong to the project and are not edited. The changelog explains how to undo them.
- The output of `git ls-files` has no size limit now: over the default 1 MB the call fails, and a large committed
  directory would have been read as untracked.

## Alternatives
- **Remove the lines on update when the directory is tracked.** Rejected: the kernel cannot tell its own line from one
  the project wrote or kept on purpose, and `.gitignore` is the project's file.
- **Stop adding the entries for specs.** Rejected: local specs are the default workflow.
- **Ask git with `check-ignore` after writing.** Rejected: more calls for the same answer, and a dry run could not
  use it.

## Consequences
A project that commits its specs gets no entry and sees why in the summary and in `--json`. Projects installed before
keep the two lines until someone removes them; after that, `update` does not bring them back. A project that commits
one spec by accident also gets no entry: it has to untrack the file for the next update to add it.
