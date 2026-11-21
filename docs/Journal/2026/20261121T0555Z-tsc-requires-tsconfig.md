---
change: tsc-requires-tsconfig
date: 2026-11-21T05:55:57Z
---

# tsc-requires-tsconfig

## Context
The Next.js adapter declared `tsc --noEmit` as available whenever `node_modules/.bin/tsc` existed. A
JavaScript Next.js project often has `tsc` installed as a transitive dependency but no `tsconfig.json`.
There, `tsc` has no project to check: it prints its help and exits 1. Under `set -e` the pre-commit hook
failed after every guard had passed, so every commit was blocked. Users had to bypass the hook or edit
it, and `clckernel update` then kept the edited hook as a local change. Next.js parts of a monorepo had
the same problem through the hoisted `tsc`.

## Decision
External tools take a new optional `requires` list of files, relative to the dir where the tool runs.
The generator puts a `[ -f '<file>' ]` test before the availability condition: in the single-stack line
(braced as a compound condition, so the redirect covers it) and in both hoisted branches of a part's
Node tool. The Next.js `tsc` declares `requires: ['tsconfig.json']`. When the file is missing, the hook
prints the usual `tsc not available, skipped` notice.

Invariant: an external tool that needs a project file runs only when that file exists where it runs.

## Alternatives
- **Fold the check into `availableIf`.** Rejected: the hoisted lookup recognizes a Node tool only by the
  exact `[ -x node_modules/.bin/<bin> ]` condition. A compound one would make monorepo parts lose the
  root binary and run `npx tsc` from the part dir.
- **Decide at install time (omit tsc without a tsconfig).** Rejected: a project that adds TypeScript
  later would get no typecheck until it ran `update` again.
- **Ignore tsc's exit code.** Rejected: real type errors must keep failing the hook.

## Consequences
JavaScript Next.js projects can commit through the hook without editing it. TypeScript projects keep the
typecheck. The TypeScript library adapter is unchanged, since its detection already requires
`tsconfig.json`. The single-stack golden snapshot changed only in the Next.js hooks' tsc line. Projects
installed with an earlier version pick up the new line on `clckernel update`, unless they edited the
hook, which `update` keeps protected as before. Other tools that need a config file can now declare it
with `requires`.
