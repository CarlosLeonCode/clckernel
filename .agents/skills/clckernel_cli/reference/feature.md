# 🚀 Playbook: \`clckernel feature <name>\`

Guide the developer through implementing a new feature strictly governed by the **AI Unified Process (AIUP)**.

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

### Step 1: Research & Impact Analysis
1. Inspect the codebase, existing modules, and architecture layers before writing any code.
2. Determine affected architectural layers (Domain, Use Cases, Infrastructure, Presentation).
3. If `docs/Journal/` has entries (`docs/Journal/<YYYY>/<timestamp>-<change>.md`), list the folder of the current year (and the previous one when useful) and read the entries that touch the area: they record why earlier changes were made.
4. If the tool running this playbook has its `clckernel-explorer` file installed (table above), delegate searches that need many files to it by name (`clckernel-explorer`) and work from its `path:line` handoff; otherwise search yourself, as before.

### Step 2: Local SDD Specification
1. Create a local specification file at \`sdds/{name}/spec.md\` (or \`sdds/{name}/01-spec.md\`).
2. Document:
   - Feature purpose and user requirements.
   - API / Domain contracts and interfaces.
   - Affected files and strict layer boundaries.
   - Planned test scenarios (unit, integration, edge cases).
   - `## Allowed files`: one bullet per exact path the change may create or edit (no globs). When this section exists, `check_scope` reads only it.
   - `## Do not load`: paths or areas the implementation does not need to read.

### Step 3: Human-in-the-Loop (HIT) Review Gate
1. Present the proposed SDD spec, contracts, and test scenarios directly to the user in chat.
2. **STOP.** Explicitly ask for developer confirmation:
   > *"Review the proposed contracts and test scenarios above. Shall we proceed to the Red TDD phase?"*
3. Wait for the user's approval before touching any production source files.

### Step 4: TDD Red Phase (Failing Test)
1. Write a failing regression or unit test demonstrating the new feature requirement.
2. Run the test suite and verify it fails with a non-zero exit code.
3. Confirm that the failure message proves the feature is missing or non-functional.

### Step 5: Clean Implementation (Green Phase)
1. If the tool running this playbook has its `clckernel-builder` file installed (table above), delegate the implementation to it by name (`clckernel-builder`): pass it the path of the approved SDD (e.g. `sdds/<name>/01-spec.md`), not the conversation. Then verify it yourself: run the tests and read the diff against `## Allowed files`. Otherwise implement the approved SDD yourself, as before (items 2-4).
   - BLOCKED, or two failures on the same criterion: take the task over yourself.
   - NEEDS_CONTEXT: answer from the SDD or ask the user, update the SDD, then delegate again.
2. Implement the minimal clean code necessary to make the failing test pass, touching only the files under `## Allowed files`.
3. Maintain strict Clean Architecture boundaries (Domain -> Use Case -> Infrastructure).
4. Re-run tests to confirm 100% green pass.
5. Close with the closing report, whoever implemented (the builder or you): status (DONE / BLOCKED / NEEDS_CONTEXT), the test command run and its output, the files touched, open doubts. A claim without output does not count.

### Step 6: Mandatory Audit Gate
1. Execute \`node tools/audit.js --change <name>\` or \`python tools/audit.py --change <name>\` (writes the report and receipt to \`sdds/<name>/\`).
2. Output the Educational Summary table to stdout.
3. Verify zero secret findings, zero layer violations, and zero N+1 heuristic findings.

### Step 7: Journal Entry
1. If `tools/check_journal.js` is installed, run `npx clckernel journal <name>` after the audit and fill in the entry it prints from the SDD: Context, Decision, Alternatives, Consequences, in English, within `journal.max_lines` (default 80) lines, with no secrets, no local paths and no links to `sdds/` (it is gitignored).
2. Stage the entry with the change: it goes in the commit that closes it (see commit.md). With `check_journal` installed the hook blocks that commit until the entry is there.
