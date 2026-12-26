---
change: fix-ci-runtimes
date: 2026-12-26T00:26:39Z
---

# fix-ci-runtimes

## Context
The six CI jobs failed on every run, for three unrelated reasons. On Node 18 the CLI did not start: `src/ui.js` requires
`@clack/prompts`, whose 1.x line ships ES modules only and asks for Node 20.12. The Python 3.9 jobs stopped at
`setup-python`, because `ubuntu-latest` moved to 26.04, which has no 3.9 build. The rest failed one test: the
known-hashes check read the `tools/__pycache__` other tests had just created. A developer machine that sets
`PYTHONDONTWRITEBYTECODE` and runs a recent Node sees none of the three.

## Decision
Invariant: every Node version in `engines` can start the CLI, and Python bytecode is never recorded or published.

- `@clack/prompts` stays on `^0.11.0`, the last line with a CommonJS build. Dependabot ignores its major updates.
- A test starts the CLI with `require()` of ES modules turned off, so a recent Node catches the crash too. Another one
  compares the `engines` of the production dependencies with ours.
- `src/ui.js` wraps the installation summary to the terminal, which 1.x did and 0.11 does not.
- CI is pinned to Ubuntu 24.04. Python 3.9 stays in the matrix because it is the `python3` macOS ships.
- `__pycache__` is left out of the known hashes, the npm package and git.

## Alternatives
- **Load 1.x with `import()` and require Node 20.12.** Rejected here: dropping a supported Node version is a breaking
  change and belongs in a major release.
- **Drop Python 3.9 from the matrix.** Rejected: the guards would stop being tested on a version users run.
- **Set `PYTHONDONTWRITEBYTECODE` in CI.** Rejected: it hides the files, and `npm pack` would still publish them.

## Consequences
New features of `@clack/prompts` 1.x are out of reach until Node 18 is dropped. The Ubuntu image has to be moved by
hand, and that move needs a decision about Python 3.9.
