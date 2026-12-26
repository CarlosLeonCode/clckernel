---
change: role-agents-multi
date: 2026-12-10T20:43:50Z
---

# role-agents-multi

## Context
The role agents (`clckernel-builder`, `clckernel-explorer`) shipped only for Claude Code, in
`.claude/agents/`. A team on another tool got neither the builder's contract (implement the SDD by path,
touch only `## Allowed files`, TDD, never commit, closing report) nor the explorer. Cursor, Gemini CLI,
Codex, GitHub Copilot and OpenCode all document project subagents now, each with its own folder, format
and permission fields. None of their docs say what happens to unknown fields, so one shared file cannot
serve them all. Cursor's docs also say it reads `.claude/agents/`, with `.cursor/agents/` taking precedence.

## Decision
One body per role (`templates/role-agents/<role>.md`); `scripts/build-role-agents.js` wraps it in each
tool's header and writes the result to `templates/role-agents/<tool>/`, committed so install copies bytes
the known-hashes table already records. A test fails when the committed files drift from the script, and a
per-tool test rejects any header field that tool does not document. Codex carries the body as a TOML
multi-line literal string, so the body may never contain `'''`.

Each file sets only what its tool can enforce: Claude Code keeps `sonnet` / `haiku` and its tool lists;
the Cursor explorer is `readonly`; the Gemini explorer gets `read_file` and `grep_search`; the Codex
explorer turns the shell tool off (Codex has no read-only sandbox for a subagent, so that explorer is
read-only only by instruction); Copilot's builder has no `agent` tool; OpenCode denies `edit` and `shell`
to the explorer and `subagent` to the builder.

`--add-agents` takes `<tools|all>`, parsed like `--add-guards`; unknown tools fail before any write. The
registry records a sorted list (`true` from the first version reads as `["claude"]`), and each tool keeps
the earlier rules: refresh what the project kept, never recreate a deleted file, drop a tool with both
files deleted. Non-Claude files set no model, so they run on the main agent's model; `agents.models` in
`.clckernel.yaml` (validated by both config twins) writes one in, and the registry stores that hash.

The `feature` and `fix` playbooks carry a tool -> file table: the running tool delegates by name only when
its own `clckernel-builder` file exists, then verifies the tests and the diff itself.

## Alternatives
- Deduce the tools from the installed mirrors: rejected, Codex and OpenCode read `AGENTS.md` without one,
  and update never adds what the project did not choose.
- Default model ids for every tool: rejected, ids change every few months; the project sets them.
- Render the files at install time only: rejected, known-hashes needs the shipped bytes in the repository.
- Antigravity and the OpenCode V1 schema: out of scope.

## Consequences
Any of the six tools can get the same builder contract and explorer. Without a configured model there is
no model saving outside Claude Code; the docs say so and cite no cost figure. The playbooks no longer name
Claude Code, so Codex, which delegates only when asked, now gets the request. The Cursor reading of
`.claude/agents/` is taken from its docs and is not verified here.
