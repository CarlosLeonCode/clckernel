# 🔧 Playbook: \`clckernel fix <issue>\`

Enforce deterministic bug fixing without quick-fix shortcuts or superficial patches.

> **Role agents.** `npx clckernel update --add-agents <tools|all>` installs two subagents for each chosen tool:
> `clckernel-builder` (implements an approved SDD) and `clckernel-explorer` (read-only search). Each tool reads
> only its own files:
>
> | Tool | `clckernel-builder` | `clckernel-explorer` |
> |---|---|---|
> | Claude Code | `.claude/agents/clckernel-builder.md` | `.claude/agents/clckernel-explorer.md` |
> | Cursor | `.cursor/agents/clckernel-builder.md` | `.cursor/agents/clckernel-explorer.md` |
> | Gemini CLI | `.gemini/agents/clckernel-builder.md` | `.gemini/agents/clckernel-explorer.md` |
> | Codex | `.codex/agents/clckernel-builder.toml` | `.codex/agents/clckernel-explorer.toml` |
> | GitHub Copilot | `.github/agents/clckernel-builder.agent.md` | `.github/agents/clckernel-explorer.agent.md` |
> | OpenCode | `.opencode/agents/clckernel-builder.md` | `.opencode/agents/clckernel-explorer.md` |
>
> Only the file of the tool running this playbook counts: a file of another tool does not. Without it, follow
> this playbook exactly as before. The SDD contract sections (`## Allowed files`, `## Do not load`), the closing
> report and `check_scope` apply to every agent.

## Mandatory Execution Protocol

### Step 1: Root Cause & Traceback Analysis
1. Analyze the issue description, error logs, and stack trace.
2. Inspect the relevant files and surrounding architecture to pinpoint the exact failure mechanism.
3. **DO NOT** edit source code directly to "try things out".
4. If `docs/Journal/` has entries (`docs/Journal/<YYYY>/<timestamp>-<change>.md`), list the folder of the current year and read the entries that touch the affected area: they record why it is the way it is.
5. If the tool running this playbook has its `clckernel-explorer` file installed (table above), delegate searches that need many files to it by name (`clckernel-explorer`) and work from its `path:line` handoff; otherwise search yourself, as before.
6. When you write an SDD for the fix (`sdds/<issue>/01-spec.md`: root cause, regression test), add `## Allowed files` (one bullet per exact path the fix may edit, no globs) and `## Do not load` (paths or areas it does not need to read). Delegating to the builder requires that SDD, approved by the user (Human checkpoint: present it and wait).
7. If the root cause is in a kernel-owned file (listed in `tools/.clckernel-managed.json`, the generated hook, `.agents/skills/clckernel_cli/` or the `clckernel` CLI), stop here and switch to [report-bug.md](report-bug.md): never patch kernel files in the project.

### Step 2: TDD Red Phase (Regression Test)
1. Write a focused test that reproduces the bug demonstrably.
2. Run the test and verify it fails with the exact error described.
3. Log the failure output as proof of regression reproduction.

### Step 3: Surgical Clean Architecture Fix (Green Phase)
1. If the tool running this playbook has its `clckernel-builder` file installed (table above), delegate the fix to it by name (`clckernel-builder`): pass it the path of the approved SDD (e.g. `sdds/<issue>/01-spec.md`), not the conversation. Then verify it yourself: run the tests and read the diff against `## Allowed files`. Otherwise implement the approved SDD yourself, as before (items 2-4); without an SDD, fix it yourself.
   - BLOCKED, or two failures on the same criterion: take the task over yourself.
   - NEEDS_CONTEXT: answer from the SDD or ask the user, update the SDD, then delegate again.
2. Apply the minimal surgical change addressing the root cause.
3. Respect layer isolation: do not bypass Domain or Use Case rules for convenience.
4. Run the regression test and confirm it passes in green.
5. Close with the closing report, whoever implemented (the builder or you): status (DONE / BLOCKED / NEEDS_CONTEXT), the test command run and its output, the files touched, open doubts. A claim without output does not count.

### Step 4: Mandatory Audit Gate
1. Execute \`node tools/audit.js\` or \`python tools/audit.py\`.
2. Output the Educational Summary table to verify no side effects or guard violations occurred.

### Step 5: Journal Entry
1. If the fix was audited as an SDD change (`audit --change <issue>`) and `tools/check_journal.js` is installed, run `npx clckernel journal <issue>` and fill in the entry from the SDD: Context, Decision, Alternatives, Consequences, short, with no secrets, no local paths and no links to `sdds/`.
2. Stage the entry with the fix: it goes in the same commit (see commit.md).
