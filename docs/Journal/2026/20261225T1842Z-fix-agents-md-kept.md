---
change: fix-agents-md-kept
date: 2026-12-25T18:42:36Z
---

# fix-agents-md-kept

## Context
Install wrote `AGENTS.md` only when the file did not exist, and said nothing otherwise. `next dev` creates one with its
own block, so a Next.js project often had the file before the kernel: it got the guards and the hook but no rules, while
the summary listed `AGENTS.md` as ready, Next steps said the agent follows it and doctor passed (#9).

## Decision
Invariant: after install or update, either `AGENTS.md` has the kernel rules or the output says it does not and where they
are. Text the project wrote in it is never changed.

- One helper, `provideAgentsMd` (`src/agents-md.js`), replaces the four write-if-missing checks (single stack, parts,
  fallback, agent-os), on install and update alike.
- The rules are recognized by any one mark (`RULE #0`, *Universal Command Interface*, the signature line, also with the
  name of the first versions), because projects rewrite the document.
- A file with only generated `<!-- BEGIN:nextjs-X -->` blocks was written by nobody: the rules go first and the original
  bytes follow. Next.js finds its blocks by their markers, so it can still replace them.
- Any other file is kept and the proposal, rules plus original text, goes to `AGENTS.md.clckernel-new`, so accepting it
  is replacing the file. The section hashes are recorded for the proposal too: once accepted, later updates keep its
  safeguard lines in step.
- `plan.agentsRules` records the result. Doctor reports a missing one as a warning, a new status that does not count as a
  failure, and stays silent when `update.exclude` lists the file.

## Alternatives
- **Append the rules to the project's file.** Rejected: it changes a document the project wrote.
- **Make doctor fail.** Rejected: keeping only its own document is a valid choice for a project.
- **Require the exact headings.** Rejected: projects that rewrote the rules would get a proposal on every update.

## Consequences
A project with its own `AGENTS.md` sees a protected entry on every update until it accepts the proposal or excludes the
file. A document that mentions one of the marks for another reason is read as having the rules. An empty `AGENTS.md` gets
them. A new kind of generated block from another tool is read as project text, which only leads to a proposal.
