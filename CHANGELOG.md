# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [2.4.2] - 2026-12-25

### Fixed

- The CLI starts again on Node 18, and on Node 20 before 20.19 and 22 before 22.12. `@clack/prompts` 1.x ships ES modules
  only and asks for Node 20.12, so every command ended in `ERR_REQUIRE_ESM` where `require()` cannot load them, although
  `package.json` accepts Node 18. The dependency is now `^0.11.0`, which has a CommonJS build. The installation summary
  wraps its own lines to the terminal, since that version does not.
- The npm package leaves out `__pycache__`, which running the Python guards creates in `tools/`; so does
  `scripts/build-known-hashes.js`.
- CI runs on Ubuntu 24.04: `setup-python` has no Python 3.9 build for the image `ubuntu-latest` points to now.

## [2.4.1] - 2026-12-25

### Fixed

- `check_mcp_contracts` no longer takes any `.tool("name", …)` call for an MCP tool registration (#13). In a package
  that depends on the MCP SDK, a call such as `bin.tool('sips', ['-g', 'all'])` blocked the commit with
  `missing_schema`. A `.tool(…)` call now counts by its last argument, the SDK's callback: an inline function counts
  in any file, a literal never does, and anything else (a handler passed by name, `wrap(handler)`) counts only in a
  file that imports from `@modelcontextprotocol/`. `registerTool` is checked as before. Not seen any more: a handler
  passed by name on a server received from another file, in a file with no SDK import.
- Install and update no longer add `openspec/*` or `sdds/*` to `.gitignore` when git tracks files in that directory
  (#10). The check that leaves out tracked paths skipped every entry with a glob, so a project that commits its specs
  stopped seeing new ones in `git status`. The entry is now left out together with its `!<dir>/.gitkeep` line and
  reported as *tracked, not ignored*; a directory where only `.gitkeep` is tracked is ignored as before. A line
  already in `.gitignore` is not edited: in a project installed with an earlier version, delete `openspec/*` and
  `!openspec/.gitkeep` (or `sdds/*` and `!sdds/.gitkeep`), or add `!/openspec/*` (`!/sdds/*`) after them.
- Tailwind is named only when the project declares it (#11). Every Next.js and Astro project was told `Tailwind CSS v4`
  in the summary and got a Tailwind v4 rule in AGENTS.md, also without Tailwind or on v3. The version now comes from
  `package.json` (`dependencies` and `devDependencies`: `tailwindcss`, or a `@tailwindcss/*` package); a part of a
  monorepo uses its own, else the root's. A range without a version (`latest`, `workspace:*`, `catalog:`) names
  Tailwind without one. Without Tailwind the line asks for the project's design tokens and says no guard checks it.
  `clckernel update` corrects section 2 of an installed AGENTS.md when it was not edited; an edited one is kept and
  the corrected document goes to `AGENTS.md.clckernel-new`. A project on v4 sees no change.
- `check_a11y`, `check_performance` and `check_seo` no longer report a tag that is only text (#12): `/<img[^>]*>/` in a
  test or `<h1>` in a JSDoc comment blocked the commit. Tags inside comments and inside string, template and regex
  literals are left out by a scanner that knows JSX (`maskTags` in `tools/_jscode.js`), so an apostrophe, a `//` or a
  `</` in JSX text does not hide the tags after it. A file the scanner cannot read is checked as before. Also:
  - the three guards skip test and generated files, as the other JS guards do (a test may mock `next/image` with an
    `<img>`);
  - more than one `<h1>` is now a warning that does not block the commit, since the guard cannot tell the branches of a
    condition apart (`severities: { check_seo: error }` makes it block). Only page files count: `page`, `layout`, `index`
    and `document` under an `app/` or `pages/` directory, `App.*`, and those names in `.html`; `homepage.tsx` or
    `src/components/index.tsx` no longer do;
  - install and update write `tools/_jscode.js` next to these guards.
- `check_ui_reuse` and `check_responsive` no longer report what is only text (follow-up of #12): `<button>` in a JSDoc
  comment, `/<button[^>]*>/` or a commented-out `className="w-[900px]"` blocked the commit. A match that starts in a
  comment is left out, and so is an element, an inline style or a viewport tag inside a string, template or regex
  literal. Class names are still read in strings, where they are written (`className="…"`, `cva('…')`). Exemptions
  (`max-w-`, `type="hidden"`, an import from `@/components/ui/`) work as before, and a file the scanner cannot read is
  checked as before. Also:
  - `check_responsive` leaves out HTML comments and the CSS comments of `.css` files and `<style>` elements;
  - both guards skip test and generated files, as the other JS guards do;
  - the messages about inline styles no longer name Tailwind;
  - install and update write `tools/_jscode.js` next to these guards too.
- Install and update say when an existing `AGENTS.md` has no kernel rules, and offer them (#9). The file was left as it
  is without a word, while the summary listed `AGENTS.md` as ready and Next steps said the agent follows it. Now:
  - a file that only holds the blocks Next.js generates (`<!-- BEGIN:nextjs-… -->`) gets the rules before them; the
    blocks stay byte for byte, so Next.js can still replace its own;
  - a file the project wrote is kept as it is, and the rules followed by its text go to `AGENTS.md.clckernel-new`. The
    summary, the first Next step and `plan.agentsRules` (`present` or `missing`, also in `update --json`) say so. A
    document that has the rules, rewritten or not, is left alone; `update.exclude: [AGENTS.md]` turns the offer off;
  - `clckernel doctor` shows a `[WARN]` for an `AGENTS.md` without the rules. It does not count as a failure.

## [2.4.0] - 2026-12-12

### Added

- Role agents, opt-in per tool with `update --add-agents <claude,codex,copilot,cursor,gemini,opencode|all>` (also
  `--add-agents=<...>`; an unknown tool or a missing value is rejected before anything is written). Each tool gets
  `clckernel-builder` (implements an approved SDD, given its path, with TDD, touching only the files under
  `## Allowed files`; returns `DONE`, `BLOCKED` or `NEEDS_CONTEXT` with the test command and its output; never
  commits or uses `--no-verify`) and `clckernel-explorer` (read-only search citing `path:line`) in the folder and
  format it documents: `.claude/agents/*.md`, `.cursor/agents/*.md`, `.gemini/agents/*.md`, `.codex/agents/*.toml`
  (body in `developer_instructions`), `.github/agents/*.agent.md` and `.opencode/agents/*.md`. One body per role
  (`templates/role-agents/<role>.md`); `scripts/build-role-agents.js` renders each tool's file into
  `templates/role-agents/<tool>/`, and a test fails when they drift. What each file makes the tool enforce: Claude
  Code, builder on `sonnet` without `Agent`, explorer on `haiku` with `Read, Glob, Grep` and `omitClaudeMd: true`;
  Cursor, explorer `readonly: true`; Gemini CLI, explorer tools `read_file`, `grep_search`; Codex, explorer
  `[features] shell_tool = false` (Codex has no read-only sandbox for a subagent, so its explorer is read-only only
  by instruction); GitHub Copilot, builder `read, edit, search, execute`, explorer `read, search`; OpenCode,
  `mode: subagent`, explorer denies `edit` and `shell`, builder denies `subagent`. The rest is instructions.
  Non-Claude files set no model, so the subagent runs on the main agent's model and there is no model saving;
  `agents.models.<tool>.{builder,explorer}` in `.clckernel.yaml` (validated by `tools/_config.js` and
  `tools/_config.py`) writes a model into that tool's files, and the registry records what was written. The
  registry records the tools as `roleAgents` (sorted list, omitted when empty); later updates refresh their files
  under the usual protection (an edited one is kept, the new version goes to `*.clckernel-new`); a deleted file is
  not recreated (*Role agents not present*, `plan.roleAgentsSkipped` in `--json`; `--add-agents <tool>` brings it
  back) and a tool with both files deleted leaves the list. A plain update or a fresh install never creates them:
  the plan lists the tools not installed under *Available* with the command, `--json` reports `plan.roleAgents`
  (the installed tools) and the install Next steps offer them. Cursor's docs say it also reads `.claude/agents/`
  (`.cursor/agents/` taking precedence); this is not verified here. The rendered files ship in `templates/` and
  are covered by `src/known-hashes.json`.
- The `feature` and `fix` playbooks: the SDD gains `## Allowed files` (one bullet per exact path) and
  `## Do not load`. A tool -> file table lists each tool's role agent files; when the tool running the playbook has
  its `clckernel-builder` file, Green delegates by name with the SDD path, then the main agent runs the tests and
  reads the diff itself, and takes the task over on `BLOCKED` or two failures on one criterion; the explorer takes
  wide searches in Research. Otherwise the agent implements the SDD itself. The closing report (status, test
  command and output, files touched, doubts) applies to every agent. `update.md` explains `--add-agents`, what each
  tool's file enforces and the models, and stops for approval. clckernel does not measure cost.
- `check_risk_spec`, an optional guard (`update --add-guards check_risk_spec`, any stack, JS only, `security`
  lens, catalog `since: 2.4.0`): on a staged commit, every high-risk file must be named by a local spec
  (`sdds/*/01-spec.md` or `sdds/*/spec.md`, read from the working tree), by its path or a folder prefix ending in
  `/` that is high risk itself (`src/` does not cover `src/auth/`), as a whole path; only specs changed at or after the last commit count, so an old spec
  does not cover later changes. Classification is path-based: CI files, migrations, a directory name or file stem equal to
  an auth or payment word (`auth`, `session`, `billing`, ...; `src/authority.js` is not classified), `.env` /
  `.env.*`, and the harness (project config, `.githooks/**`, `tools/guards/**`, kernel-owned files included).
  Each uncovered file is reported with its rule group and the spec to create, never with its contents; a change
  with no high-risk file is skipped. New config key `risk` (`paths` replaces the classification, `ignore`,
  `specs`), validated by `tools/_config.js` and `tools/_config.py`. Limits: it checks that a spec names the file,
  not the spec's quality or a human approval; freshness is read from file times; it misses high-risk code outside the listed paths; it runs at
  commit time only (skipped in last-commit mode and CI, since the specs are local).

### Changed

- `check_scope` (optional guard): when the active SDD has an `## Allowed files` section, only the paths listed
  there declare scope; a path cited elsewhere (evidence, another file of the SDD) is reported as unrelated, and
  the same-directory warning stays. An SDD without the section is read as before.

### Fixed

- `check_ui_reuse` checks only React UI: each changed file is judged by its nearest `package.json` (as of the
  snapshot), and a file of a package that depends on neither `react` nor `next` (a library that builds an HTML
  string, a backend part of a monorepo) is no longer flagged for raw `<button>`/`<input>`/`<select>`. A file with
  no `package.json` above it is checked as before; when no changed file is in a React package the guard is skipped
  and says so.
- The Next.js pre-commit hook runs `tsc --noEmit` only when `tsconfig.json` exists. A JavaScript project with
  `tsc` in `node_modules` but no `tsconfig.json` had every commit blocked after all guards passed: `tsc` without
  a project prints its help and exits 1. Without the file the hook now prints `tsc not available, skipped`, as it
  does for a missing binary. Next.js parts of a monorepo check their own `tsconfig.json` before using their own
  or the hoisted `tsc`. External tools take a new `requires` list of files, checked where the tool runs.

## [2.3.0] - 2026-11-06

### Added

- `update` reports what is new since the project's version: the registry's `kernelVersion` (now returned by
  `readRegistry`) is compared with a new optional `since` field of the catalog (`2.2.0` for
  `check_sql_migrations`, `check_query_efficiency` and `check_mcp_contracts`). A *New since <installed>
  (<current>)* section lists each new bundled guard with what it checks, `[blocks commits]` when its default
  level blocks, `(installed)` when the project has it, an `adopt` line (what to check before adopting it) and
  the `--add-guards` command; the update next steps list the command of each new guard not installed. Nothing is
  installed without `--add-guards`. A registry without `kernelVersion` reports nothing new.
- `update --json` (with or without `--dry-run`): stdout gets one JSON object, `clckernel.update-plan/v1`, with
  the plan, `kernelVersion`, `whatsNew`, warnings and plain-text next steps, and no banner or colors; an error
  prints `{ contract, success: false, error }` and exits 1. `--json` twice, or on another command, is rejected.
- The `update` playbook runs `npx clckernel update [dir] --dry-run --json`, reviews each `whatsNew` entry (what
  it does, whether it blocks commits, the project against `adopt`, a recommendation) and stops for approval;
  Phase 2 adds only the approved guards.
- `check_journal` (JS, optional; `update --add-guards check_journal`, `since: 2.3.0`): for each
  `sdds/<change>/audit-receipt*.json` whose `commitHash` is the current HEAD, the commit needs the change's entry
  `docs/Journal/<YYYY>/<YYYYMMDDTHHMMZ>-<change>.md` in the index or in HEAD; staged entries need a valid name, a
  frontmatter `change:` matching it, the sections Context, Decision, Alternatives and Consequences, and at most
  `journal.max_lines` lines. Receipts of other commits are ignored; without `sdds/` (CI) it is skipped. The numbered
  ADRs at the root of `docs/Journal/` are not checked.
- `clckernel journal <change> [targetDir]` creates that entry from a template (UTC timestamp, the `audit --change`
  name rule) and refuses a change that already has one.
- `.clckernel.yaml` key `journal`: `dir` (default `docs/Journal`) and `max_lines` (default 80), validated by
  `tools/_config.js` and `tools/_config.py`.
- The `feature`, `fix` and `commit` playbooks read the year's journal entries during Research and, with
  `check_journal` installed, create the change's entry after the audit and commit it with the change.
- The catalog `since` of an entry may be the next minor of the package version, so a guard is declared before
  its release.

## [2.2.1] - 2026-11-05

### Fixed

- `verify_tdd` (JS and Python) applies `tdd.ignore` to tests too: a matching file is left out of the
  verification, code or test. An end-to-end spec owned by another runner (e.g. `e2e/**` for Playwright) is no
  longer handed to the unit runner, which reported "Changed tests do not pass" for a test that never ran.

## [2.2.0] - 2026-11-04

### Added

- Technology detection: Supabase (`supabase/config.toml` in the root or a part), a configured SQL migrations
  folder (`sql_migrations.paths`), a Node data client (`@supabase/supabase-js`, `drizzle-orm`,
  `@prisma/client`, `postgres`, `pg`) and an MCP server (`@modelcontextprotocol/sdk`). The install summary shows
  a row per technology and AGENTS.md lists each technology guard.
- `check_sql_migrations`: SQL migration rules on the changed files, each with its own level
  (`sql_migrations.severities`): applied migrations are immutable, `create table` in the checked schemas needs
  `enable row level security` in the same file, `security definer` functions set `search_path`, no write grants
  to anonymous roles, `drop table` / `drop column` are named warnings. Comments, string literals and
  dollar-quoted bodies are ignored. A later `alter function … set search_path` satisfies `search_path`;
  `set search_path` sets the schema of unqualified names; quoted identifiers keep their case; `drop <column>`
  without `column` is named; *applied* means present at the merge-base with the branch's upstream when there
  is one (else HEAD), so a migration only committed locally may still change.
- `check_query_efficiency` (JS/TS counterpart of `check_db_efficiency`): query calls of supabase-js, drizzle,
  prisma, postgres and pg awaited inside loops (N+1, a heuristic: warning by default) and supabase-js
  `select('*')` without `limit`/`range` (warning); extra patterns in `query_efficiency.call_patterns`.
  Pagination loops (`.range(`, `.offset(`, `skip`, `cursor`, SQL `OFFSET`) and functions defined inside a loop
  (a handler registered per route) are not N+1; statements without semicolons end at the end of the line.
- `check_mcp_contracts`: every MCP tool registration (`registerTool`, and the deprecated `tool()`) declares an
  input schema (`missing_schema`). With `mcp_contracts.contracts_modules` configured the schema must be imported
  from them, never inline; with `mcp_contracts.forbid_data_clients: true` a file that registers tools imports no
  data client. Both are off by default.
- `.clckernel.yaml` keys `sql_migrations`, `query_efficiency`, `mcp_contracts` and `ui_reuse`, validated in
  `tools/_config.js` and `tools/_config.py` (per-rule levels `error`, `warning` or `"off"`, quoted). Both readers
  reject an invalid `query_efficiency.call_patterns` regex. The guards fall back to each section's defaults when
  an older `tools/_config.js` (kept because you edited it) does not know the section.
- Library parts: a subdirectory with a package manifest that no framework adapter matches is a library part
  of its ecosystem: `TypeScript Library` (`package.json`, or an Nx `project.json` without one, + `tsconfig.json`; the hook runs `tsc --noEmit`
  inside it with the part's or the hoisted root `node_modules/.bin/tsc`), `JavaScript Library`
  (`package.json` or an Nx `project.json`; JS guards only), `Python Library` (`pyproject.toml` / `setup.py` / `setup.cfg`; ruff and
  pytest), `PHP Library` (`composer.json` without `artisan`; phpstan and Pest / PHPUnit from `vendor/bin`) and
  `Ruby Library` (`*.gemspec` or `Gemfile` without `config/routes.rb`; rubocop and RSpec, or Minitest via
  `rake test`). Library parts count on their own: a repository of libraries only is a `monorepo`, and a
  framework at the root plus library packages is `fullstack`. The root is never a library part; a
  `JavaScript Library` is dropped when another node part already installs the JS guards; an Agent-OS root
  whose only parts would be libraries stays Agent-OS. AGENTS.md lists each library part with its test runner.
- Part discovery: `libs/*` (Nx) is a conventional part directory; `lerna.json` `packages` and `go.work`
  `use` directories are read as part patterns; workspace patterns accept `dir/*/*` and a trailing `dir/**`
  (descending until a directory with a package manifest), up to three levels deep. A root `Cargo.toml` with
  `[workspace]` stays one part (its member crates are not separate parts).

### Changed

- Tests, fixtures and docs use neutral synthetic examples: retired-guard tests run on a synthetic fixture
  (`test/fixtures/retired_guards/`) with its hash injected into the known-hashes table, and the forbidden-name
  check derives the retired guard names from that table. The shipped table is unchanged.
- `clckernel update` re-detects technologies: the registry (`tools/.clckernel-managed.json`) records the
  technologies detected at install/update (`technologies`); one detected since (a `Dockerfile`, a
  `supabase/config.toml`, a data client or the MCP SDK in a `package.json`) brings its guard, listed as
  *added for newly detected technologies* (`--dry-run`: *would add*). A registry without the list (older
  releases) is a baseline: that update records the current technologies and adds nothing (their guards are
  listed as available), so a guard you removed is not brought back.
- `--add-guards` accepts any bundled guard of the catalog (e.g. `check_api_contracts`, `check_storybook`,
  `check_scope`, the new technology guards): one foreign to the stack prints a warning, is recorded in the
  registry (`extraGuards`) and is refreshed by later updates instead of being reported as retired.
- `clckernel update` refreshes the kernel-owned AGENTS.md sections (the *Parts* table and the per-part
  safeguards, or section 2 of a single stack) only when their text is what the kernel last wrote (a sha256 per
  section in the registry, `agentsSections`) or already the new text; a section you edited, or one an older
  install recorded no hash for that differs, keeps AGENTS.md untouched and the proposal is written to
  `AGENTS.md.clckernel-new`. Every other section is never touched, a document without those headings is left
  alone, and `--dry-run` writes nothing.
- AGENTS.md promises only what is installed: Next.js lists Zod contracts and Storybook coverage as
  agent-enforced (addable with `--add-guards`), Astro's UI reuse and design tokens and Go's Clean Architecture
  are agent-enforced, Agent-OS marks its Dual-Layer and `sdds/` lines, the fallback frontend template marks
  what it does not install, and section 2 is built from the guards actually installed: a technology guard you removed is not listed, a
  stack guard you removed is marked not installed, a guard added with `--add-guards` is listed, and the Zod line
  names `check_api_contracts` once it is installed. `check_seo` is described as what it
  checks (single `<h1>`, GEO meta formats, LCP image priority, `target="_blank"` rel), not page metadata or
  OpenGraph. Catalog: `check_api_contracts` and `check_storybook` are `manifest: false`.
- The JS guards and `verify_tdd` share one list of generated files (`GENERATED_FILES` in `tools/_config.js`):
  `check_query_efficiency` and `check_mcp_contracts` now also skip `*.gen.*` and `__generated__/`.
- `verify_tdd.js`: a workspace part whose `package.json` does not declare vitest/jest uses the workspace
  root's, and a part `node_modules` without the runner binary falls through to the root `node_modules/.bin`.
- `tdd.ignore` defaults to generated code (`**/database.types.ts`, `**/*.generated.*`, `**/*.gen.*`,
  `**/__generated__/**`, `**/generated/**`) in `verify_tdd.js` and `verify_tdd.py`; setting the key replaces it.
- `check_ui_reuse`: files under `**/components/ui/**` (`ui_reuse.primitives`) are exempt from the raw
  `<button>` / `<input>` / `<select>` rules; raw color classes are still reported there.

### Fixed

- `check_architecture` and `check_performance` no longer say "Not a Next.js project" in a monorepo or
  full-stack repository whose Next.js package had no changed file: the skip now reads "No changed files in a
  Next.js package — skipping". A repository without any Next.js package keeps the previous messages.

## [2.1.0] - 2026-11-04

### ⚠ BREAKING CHANGES

- The license changed from MIT to AGPL-3.0-only (see *Changed*). Releases up to and including 2.0.4 stay MIT.

### Added

- `guard_exclude` in `.clckernel.yaml`: `{ <guard name>: [globs] }` keeps paths out of one guard only, for
  every guard and stack (kernel guards and `tools/guards/` project guards, JS and Python). The changed-file
  helpers (`_changes.js/.py`) drop the globs of the guard that is running: both audit orchestrators set
  `CLCKERNEL_GUARD` to the guard's file name for in-process and subprocess guards, and a guard run directly is
  named by its own file; `verify_tdd` removes `CLCKERNEL_GUARD` from the test runs it starts. Validated like `severities` (`Invalid .clckernel.yaml: key "guard_exclude.<name>…"`).
  Prefer it to `exclude_paths`, which hides the paths from every guard (the TDD verifier included). The
  repository-wide listing (`listFiles` / `list_files`) stays unfiltered, as with `exclude_paths`.
- `scan_secrets` (JS and Python): a line that carries the marker `clckernel: allow-secret` is not reported;
  the marker covers that line only.

### Changed

- Relicensed from MIT to AGPL-3.0-only with the Installed Files Exception (`LICENSE-EXCEPTION.md`): files
  CLC Kernel installs into a project can be used under that project's own terms. Trademark policy added
  (`TRADEMARKS.md`), copyright notice in `NOTICE`, and contributions now need a DCO sign-off
  (`git commit -s`). Releases up to and including 2.0.4 remain available under the MIT License.

## [2.0.4] - 2026-11-03

### Added

- Website: the brand logo's palette (sky blue accent, amber used sparingly) replaces the lime accent; the lion
  head is the nav mark and favicon; social cards use `images/brand/og.jpg`. The hero figure is now one
  interactive three.js scene that follows a four-chapter story as the page scrolls (one rulebook, your AI
  works, every change is checked, you approve what matters): visitors send good, risky or needs-approval
  changes and approve waiting ones. Without WebGL, with reduced motion or with Save-Data each chapter shows a
  static illustration instead.

### Fixed

- Kernel files no longer break the project's linters. Every JS and Python file install and update write into
  `tools/` starts with file-level pragmas that declare it kernel-owned (`/* eslint-disable */`,
  `// biome-ignore-all lint:`, `// @ts-nocheck`; `# ruff: noqa`, `# flake8: noqa`, `# pylint: skip-file`,
  `# mypy: ignore-errors`, `# isort: skip_file`, `# fmt: off`), added by the single write point for kernel files
  (`src/managed-header.js`, `writeManaged`), so the registry hash is what is on disk and the project's linter
  config is never edited. Project files (`tools/guards/`, `.clckernel.yaml`, `AGENTS.md`) get none, and the
  install's Next steps no longer tell to ignore `tools/**`. `update` from 2.0.3 rewrites intact kernel files with
  the header (registry or known hashes) and protects only locally edited ones. Real findings fixed in the shipped
  tools: `audit.js` declared a local named `module` (Next.js `no-assign-module-variable`), an unused `REPO_ROOT`
  and empty `catch` blocks; `check_skills.js` had a literal BOM in a regex; `verify_tdd.js` used a dynamic
  `delete` and a control character in a regex (now `util.stripVTControlCharacters`); `audit.py` an ambiguous
  name `l`; `celery_guard.py` f-strings without placeholders; `check_architecture.py` an unused `re` import.

## [2.0.3] - 2026-11-03

### Added

- Website: a new plain-language home page (EN `/`, ES `/es/`) with a lazy-loaded three.js figure and GSAP
  motion, and a separate technical page (`/how-it-works`, `/es/how-it-works`) holding the loop, guards, stacks,
  file anatomy, quickstart, known limits and glossary. The unused `ogl` background was removed.

### Fixed

- Projects with `"type": "module"` in `package.json`: install and update write `tools/package.json`
  (`{ "type": "commonjs" }`, kernel-owned, listed in `tools/.clckernel-managed.json`; a project file is kept)
  whenever a JS file goes into `tools/`, so the CommonJS guards and the pre-commit hook no longer crash with
  `require is not defined in ES module scope`. `doctor` gains a *tools/ JS runs as CommonJS* check whose
  failure says what to run or change; `verify_tdd.js` does not treat that marker as a project root; the
  install's Next steps tell to add `tools/**` to the linter's ignores.

## [2.0.2] - 2026-10-29

### Added

- `clckernel report-bug <summary>`: an agent command (playbook `reference/report-bug.md`) for bugs in CLC
  Kernel itself. The agent decides whether the failing file is kernel-owned, never patches it in the project,
  offers a temporary `.clckernel.yaml` workaround (`severities`, `exclude_paths`, `update.exclude`,
  `tdd.ignore`), prepares a bug report and explains the fork + pull request path (or an issue), waiting for the
  user's approval before anything outward-facing. Every generated AGENTS.md gains an "If the bug is in CLC
  Kernel" section (and a `report-bug` row in the command tables); the `fix` playbook switches to it when the
  root cause is kernel-owned; `npx clckernel report-bug` prints the agent-command message and the issues URL.

### Fixed

- `check_a11y` reads each JSX tag whole: attributes on later lines (an `aria-label`, an `alt`, an
  `onKeyDown`) are seen, hidden inputs and inputs removed from the accessibility tree (`hidden`, `aria-hidden="true"`, a `hidden`
  class, inline `display: none`) are skipped while `sr-only` and responsive `md:hidden` inputs are still checked, inputs labelled through `htmlFor`/`for` or wrapped by a
  `<label>` pass, spread props are not reported, and components named `Input`/`Img` are no longer treated
  as native elements.

## [2.0.1] - 2026-10-25

### Fixed

- `npx clckernel` no longer prints the `clc-forge` deprecation notice. The legacy `clc-forge` and
  `create-clc-forge` binaries now point to `bin/deprecated.js`, so npx runs the bin named like the package
  instead of the first (alphabetically sorted) one.

## [2.0.0] - 2026-10-26

### ⚠ BREAKING CHANGES

- **Strict YAML subset for `.clckernel.yaml`.** `check_custom` (JS and Python) now parses a documented YAML
  subset and fails closed: a config that relied on lenient parsing, or that contains invalid rules or invalid
  regexes, now fails the pre-commit hook instead of being silently skipped.
- **Frontend hook location.** On Next.js and Astro projects the pre-commit hook is written to `.husky/` only
  when Husky is active; otherwise it goes to `.githooks/` with `core.hooksPath`. Re-running `update` may move
  your hook.
- **Legacy `clc-forge` artifacts.** Installs no longer create the `clc_forge_cli` skill, the
  `clc_forge_context.mdc` Cursor rule or `.clc-forge.resolved.json`, and `clckernel update` removes them when
  they are provably harness-generated (it reports anything it keeps).
- **`check_hitl` requires an explicit marker.** A changed skill or playbook must contain a `HITL:` line or a
  `## Human checkpoint` / `## HITL` section; words such as "review" or "confirm" no longer pass. The guard now
  also covers `playbooks/` and evaluates the files changed in the commit. Existing Agent-OS repositories may
  start failing when they touch a skill or playbook without a marker.
- **Domain guards leave the kernel.** The two domain-specific guards are no longer shipped
  or installed, and Agent-OS detection no longer reacts to project-specific package names or a
  domain-specific description (`agent-os` and `ai-agents` still work). `clckernel update` leaves
  copies installed by earlier releases exactly where they are in `tools/` (never moves or deletes them), takes
  them out of the registry and reports them as retired kernel guards, so they keep running as project guards.
- **The pre-commit hook and `clckernel audit` run the same guards (sdds/unified-discovery).** The generated hook
  no longer lists one line per guard plus a `tools/guards/` loop: it calls `node tools/audit.js --hook` and
  `python3 tools/audit.py --hook` (each when installed; with neither the commit fails), then the external tools.
  The orchestrators discover every guard — kernel guards and project guards, both `tools/guards/*` and
  unmanaged `check_*` / `scan_*` / `verify_*` / `*_guard` files at the top of `tools/` — and run each exactly
  once (`.js` via `audit.js`, `.py` via `audit.py`; a lone orchestrator runs both languages). A project guard
  placed at the top of `tools/`, previously run only by `clckernel audit`, now also blocks commits. A guard the
  registry lists but that is missing on disk now fails the hook and the audit. `--hook` writes no report or
  receipt and prints one line per guard. Re-run `clckernel update` to get the new hook.
- **Retired kernel guards stay in place.** A guard in the registry that the current kernel no longer ships is
  kept where it is (no move to `tools/guards/`, which broke guards that `require` a sibling such as
  `./_changes`), leaves the registry, and `update` reports it as "retired kernel guard kept as project guard".
  `updateHarness()` returns `retiredGuards` instead of `guardMigration`.
- **`.clckernel.yaml` is read by install, update and the guards; keys without an effect are gone
  (sdds/config-foundation).** `active_guards`, `phases`, `gate_mode`, `layers` and `scope` never
  changed anything: they now print a deprecation warning and are ignored (`severities` got a real effect in
  sdds/audit-cli, below). The config-driven metadata path (`.clckernel.resolved.json`, `CLCKERNEL_SEVERITIES`) is
  removed. An invalid value now stops install, update and every guard with
  `Invalid .clckernel.yaml: key "<key>" — <reason>`.
- **The audit writes a report only when told where (sdds/audit-cli).** `node tools/audit.js`,
  `python3 tools/audit.py` and `clckernel audit` used to write `05-audit-report.md` and `audit-receipt.json`
  into a guessed folder (the first directory under `sdds/`, or `sdds/audit-run/`), i.e. into an unrelated spec.
  Now a plain run only prints the summary; `--change <name>` (also `clckernel audit [dir] --change <name>`)
  writes both files to `sdds/<name>/`, creating that folder only then. `<name>` must be one path segment.
  The orchestrators take `[targetDir] [--hook] [--change <name>] [--staged]`; any other flag, a second
  positional or `--hook` with `--change` exits 2 with the usage (unknown flags used to be ignored). The Python
  orchestrator now resolves `sdds/` against the target directory, like the JS one. Agents that need the report
  must pass `--change <sdd name>`: re-run `clckernel update` to get the AGENTS.md and playbook wording.

### Added

- **Onboarding after install (sdds/onboarding).** A real install ends with a "Next steps" block true to that
  install: commit the harness (or the exact command that activates the hook when it is not active), the AI
  harnesses whose mirrors were written, `clckernel start`, `npx clckernel audit`, `tools/guards/` and
  `npx clckernel update --dry-run`. An update prints a short one only when protected `*.clckernel-new` files or
  available guards need attention. Every generated AGENTS.md gains a "First session after install" section, and
  the skill triggers on it: the user's request comes first; otherwise the agent explains what is installed, asks
  one question (run the `start` playbook or keep the defaults) and stops.
- **Red→Green TDD verification for Go, Rust, Ruby and PHP (sdds/tdd-other-stacks).** `tools/verify_tdd.js`
  gains language profiles (`go test`, `cargo test --test`, RSpec / Minitest through bundler, Pest / PHPUnit),
  grouped by the nearest `go.mod` / `Cargo.toml` / `Gemfile` / `composer.json`, and is installed for the Go,
  Rust, Rails and Laravel stacks: their commits now fail when production code changes without a test that
  fails on `HEAD` and passes on the staged code. A missing toolchain fails closed with an install hint. Rust
  unit tests inside `src/` cannot be separated for the red run: a `src/` change needs an integration test.
- **Wider secret coverage in `scan_secrets` (sdds/secret-patterns).** New labels: `Anthropic API Key`,
  `OpenAI Project Key` (project, service-account and admin keys), `Google API Key`, `Slack Token`, `GitHub Token`
  (OAuth, user, server and refresh prefixes) and `GitHub Fine-Grained PAT`. `Quoted Key Secret` flags a quoted
  JSON/YAML key (`"api_key": "…"`) whose value holds a letter and a digit. `Dotenv Secret` flags a committed
  `.env`, `.env.*` or `*.env` file (unquoted values included) when a secret-looking variable has a real value;
  `.env.example`, `.env.sample` and `.env.template` are left alone. Both generic rules skip placeholders (`${VAR}`,
  `<…>`, `changeme`, `your-…`, `xxx`, one repeated character, …). Existing labels are unchanged. The pure matcher
  is exported as `findSecrets(text, filename)` (JS) and `find_secrets(text, filename)` (Python).

- **Non-blocking warnings in the audit and the pre-commit hook (sdds/audit-cli).** A guard result may carry
  `level: 'warning'`, and `.clckernel.yaml` `severities: { <guard name>: warning | error }` sets it per guard
  (overriding the guard; values are validated — the key is no longer deprecated). A failing guard at `warning`
  prints `WARN`, does not change the exit code, and is listed separately in the report and in the receipt's
  `warnings`; the verdict is `PASSED_WITH_WARNINGS` when only warnings failed. A guard that crashes (throws,
  returns no result, cannot run, or is missing) always blocks, whatever its severity. `--staged` is accepted as
  an explicit name for the default snapshot (staged changes, else the last commit).

- **Configuration keys with a real effect (sdds/config-foundation).** `exclude_paths` (paths no diff-based guard
  evaluates), `mirrors.list` / `mirrors.required` (mirrors install creates and `check_symlinks` verifies),
  `hitl.markers` / `hitl.paths` / `hitl.optOut` (`check_hitl`), `update.exclude` (paths install/update never
  write; reported as *excluded by config*) and `tdd.code` / `tdd.ignore` (what `verify_tdd.js/.py` count as
  production code, e.g. Python tools tested by JS tests). Defaults keep the earlier behaviour. One schema in
  `tools/_config.js` and its twin `tools/_config.py` (the Python YAML fallback parser moved to `tools/_yaml.py`),
  installed next to `_changes.js/.py`. README "Configuration" lists every key.

- **Safe `update` and `--dry-run` (sdds/safe-update).** `clckernel update` and a reinstall with `--yes` never
  overwrite a kernel file (`tools/*`, the pre-commit hook, the `clckernel_cli` skill) they cannot prove is
  theirs and intact: a locally edited file, or a project file that only shares a kernel file's name, is kept
  and the new version is written as `<file>.clckernel-new` (added to the consumer `.gitignore`). An older
  intact install without hashes still updates silently: `src/known-hashes.json` holds the sha256 of every
  version the kernel published (built from the git history by `scripts/build-known-hashes.js`).
  `--dry-run` (`clckernel update [dir] --dry-run`, `clckernel [dir] --yes --dry-run`) prints the plan and
  writes nothing — no files, directories, `.gitignore` or `git config`.

- **Full-stack and monorepo support.** The detector finds code parts at the root, in declared workspaces
  (`package.json#workspaces`, `pnpm-workspace.yaml`) and in conventional directories (`frontend`, `backend`,
  `web`, `api`, `server`, `client`, `apps/*`, `services/*`, `packages/*`). Several parts install the union of
  their guards once, run each part's external tools inside its directory, list the parts in AGENTS.md and in
  the install summary, and `update` re-detects them. `verify_tdd.py` and `verify_tdd.js` group the changed
  files by their nearest project root and verify red→green per group; code changed in a part without a test
  in that part fails. A repository with a single part at its root is installed exactly as before.
- `tools/verify_tdd.py` now runs the changed tests with pytest and requires them to fail on the base tree and
  pass on the staged tree; it is installed for FastAPI and Django.
- `tools/verify_tdd.js`, its twin for vitest, jest and node:test, installed for Next.js, Astro and Agent-OS.
- `tools/_changes.js` / `tools/_changes.py`: guards read the staged snapshot (or `HEAD` when nothing is staged)
  instead of the working copy.
- `clckernel audit [dir]` runs every installed audit orchestrator.
- `tools/.clckernel-managed.json` registry, so guards and both TDD verifiers skip the harness's own files and
  the first commit after an install passes the real hook.
- `scan_secrets` detects Stripe `sk_`/`rk_` live and test keys.
- Generic Agent-OS detection: `SKILL.md` in `skills/<name>/`, `.agents/skills/<name>/` or
  `.claude/skills/<name>/`, or a `playbooks/` / `rules/` folder with Markdown (the `package.json` keywords
  still work). The harness's own skill is ignored, and a code stack in the same repository wins.
- Agent-OS guards `check_skills` (SKILL.md frontmatter: `name`, `description`, unique names),
  `check_links` (relative Markdown links resolve in the commit) and `check_placeholders` (forgotten draft
  markers outside `templates/`); `check_custom` is now installed for Agent-OS.
- `listFiles` / `list_files` in `tools/_changes.*`: every file of the snapshot being verified.
- **Project guards run.** Every generated pre-commit hook ends with a generic block that runs each
  `tools/guards/*.js` with `node` and `tools/guards/*.py` with `python3` (alphabetical, after the kernel guards;
  no-op without `tools/guards/`), and `audit.js` / `audit.py` report them. A non-zero exit blocks; the standard
  JSON result is used when printed. Guards can import the snapshot helpers (`require('../_changes')`).
- Agent-OS guard `check_data_files`: every changed `.json` file must parse (snapshot content, any folder).
- CI on Node 18/20/22 and Python 3.9/3.13 (without PyYAML), plus a shared YAML conformance suite and
  regression tests for documentation claims and repository hygiene.

### Changed

- **Mixed stacks keep both audit reports (sdds/residual-fixes).** When `tools/audit.js` and `tools/audit.py`
  are both installed, `--change <name>` makes each orchestrator write its own pair:
  `05-audit-report.js.md` + `audit-receipt.js.json` and `05-audit-report.py.md` + `audit-receipt.py.json`
  (before, `clckernel audit --change` ran both and the second overwrote the first). Single-orchestrator
  projects keep `05-audit-report.md` and `audit-receipt.json`.
- **`update` never adds what the project did not choose.** It refreshes only the guards the project has (in
  the registry or present in `tools/`) and runs only those in the hook; the stack's other guards are listed
  as *available, not installed* and opted in with the new `clckernel update --add-guards <name,...|all>`
  (an unknown name exits 1 without writing). It no longer recreates IDE mirrors the project deleted (*not
  present (skipped)*), and neither install nor update adds a `.gitignore` entry for a path git tracks
  (*tracked, not ignored*). `--dry-run` shows the three new sections. A part added to a monorepo gets its
  external tools on update; its guards are offered as available.
- **The kernel skill obeys `check_hitl`.** `check_hitl` no longer exempts `clckernel_cli` (it also reads
  registry-listed files, via the new `includeManaged` option of `_changes.js`); the skill gains a
  `## Human checkpoint` section: approval before code after a spec, before committing, before destructive
  steps, and no publishing without an explicit request. The retired `clc_forge_cli` and vendored plugin
  skills (`impeccable`) stay exempt.
- **Hashed registry.** `tools/.clckernel-managed.json` is now `{ "kernelVersion", "files": [{ "path",
  "sha256" }] }` and also covers the hook and the skill; `_changes.js`/`_changes.py` read both this and the
  older list format, and `update` migrates it. Protected files are left out of it.
- **Every install/update write goes through `src/io.js`**, one write point that applies the ownership rule and
  records the plan. The `update` summary now lists written, unchanged, protected, moved, removed, `.gitignore`
  and `git config` changes, and exits 0 with a visible warning when files were protected. `update` rejects
  unknown flags.
- **Old domain guards are moved only when intact.** A locally modified copy of either domain guard stays in
  `tools/` with a warning instead of being moved.

- Generated hooks run under `set -e` without `|| true`; audit orchestrators report a crashing guard as
  FAILED.
- Hooks run each stack's external tools (ruff, pytest, rubocop, rspec, phpstan, golangci-lint, go test, cargo)
  when available and print "not available, skipped" otherwise; Rails, Go, Laravel and Rust run the secret scan.
- Choosing another stack in the prompt selects a real adapter instead of only changing the project type.
- Agent-OS: the kernel installs only guards that hold for any Agent-OS (domain rules belong in the project's
  `tools/guards/`); `check_symlinks` also fails a rule mirror that does not point to `AGENTS.md` (symlink or
  identical copy); the generated `AGENTS.md` describes only the folders the repository has, and its Clean
  Creation State rule is domain-neutral (a field without a real value stays empty or `null`).
- The CLI refuses missing targets and reserved words as directories, sets `core.hooksPath` only at the
  repository root when unset or already `.githooks`, and `doctor` exits 1 when a check fails.
- `scan_secrets` redacts detected secrets in its output.
- Documentation, the website and generated `AGENTS.md` describe guards by what they check and drop claims the
  code does not support.

### Fixed

- A fresh install no longer adds `.agents/skills/clc_forge_cli/`, `.clckernel.resolved.json` or
  `.clc-forge.resolved.json` to `.gitignore`; each is added only when that artifact exists in the project.
- `check_scope.py` reads paths that start with a dot (`.agents/...`, `.clckernel.yaml`,
  `.github/workflows/ci.yml`; extension-less dotfiles such as `` `.gitignore` `` in backticks) and no longer
  truncates table cells (`| src/foo.js |` was read as `oo.js`) (sdds/final-sweep).
- Docs and website describe the real hook (`.githooks/pre-commit` calling `tools/audit.js --hook` /
  `tools/audit.py --hook`, `.husky/pre-commit` only when Husky already runs the hooks), the real install
  command (`npx clckernel` / `npx clckernel . --yes`; `start` is an agent command) and only real
  `.clckernel.yaml` keys. The AGENTS.md command tables and the playbooks name the CLI options (`--change`,
  `--dry-run`, `--add-guards`) and no longer say `start` materializes `.clckernel.yaml`; the READMEs gained
  a "Known limitations" section (sdds/final-sweep).
- Install/update decide from the repository's own (`--local`) `core.hooksPath`: a global or system value
  (a user-wide hooks dir) no longer blocks setting `.githooks` nor makes a frontend project look like Husky.
  The local value is set and a note says a global `core.hooksPath` is configured (sdds/residual-fixes).
- `check_architecture.py` decides Django vs Clean Architecture per changed file, from its nearest project root
  (`manage.py`, `pyproject.toml`, `setup.cfg`, `requirements*.txt`), so a Django app in `backend/` or
  `apps/api/` gets the Django rules and a FastAPI part next to it keeps the layer rules (sdds/residual-fixes).
- `verify_tdd`: a file native to one verifier that matches `tdd.code` is handed to the other-language verifier
  when both are installed (`.py` to `verify_tdd.js`, JS/TS to `verify_tdd.py`), so "Python tools tested by JS
  tests" no longer fails `verify_tdd.py` for lack of a pytest test. With one verifier nothing changes
  (sdds/residual-fixes).
- Website: no "100% Verified Code" claim; the file-tree hook example is the generated `.githooks/pre-commit`
  (`audit.js --hook` / `audit.py --hook`, then external tools; `.husky/` only when Husky is active)
  (sdds/residual-fixes).
- `scan_secrets.py` matches the assignment rules case-insensitively, as the JS guard always did, and splits
  lines the same way, so both report identical findings.
- `check_custom`: Python glob translation, JS/Python glob parity and an infinite loop on empty regex matches.
- `check_architecture`: classifies layers by path segment and checks every imported name, including relative
  imports.
- `check_migrations`: compares upgrade and downgrade to check that destructive upgrades are reversed.
- `check_db_efficiency`: flags only ORM-like calls inside loops, not `dict.get` or `requests.get`.
- `postgres_guard`: detects unsafe SQL passed to `execute()`.
- `check_ui_reuse`: skips test files and harness-owned `tools/` sources.
- A domain sync guard reports drift instead of writing files from the hook (`--fix` keeps the old
  behavior).
- Technology guards are run by the generated hook and discovered by `audit`.
- `update` prints success lines with a defined color.

### Deprecated

- The `clc-forge` and `create-clc-forge` binaries print a deprecation notice and will be removed in the next
  major release; use `clckernel`.
- `.clc-forge.yml` / `.clc-forge.yaml` still load with a warning; rename them to `.clckernel.yaml`.

### Upgrade notes

- Run `clckernel update` in each existing project to refresh guards, the hook and the managed-files registry,
  then review any `.clckernel.yaml` that now fails to parse.
- After pulling this repository on another machine, regenerate the local IDE mirrors (they are no longer
  tracked) with `clckernel update`.

## [1.2.19]

- Previous release.

[Unreleased]: https://github.com/CarlosLeonCode/clc_forge/compare/v2.4.2...HEAD
[2.4.2]: https://github.com/CarlosLeonCode/clc_forge/compare/v2.4.1...v2.4.2
[2.4.1]: https://github.com/CarlosLeonCode/clc_forge/compare/v2.4.0...v2.4.1
[2.4.0]: https://github.com/CarlosLeonCode/clc_forge/compare/v2.3.0...v2.4.0
[2.3.0]: https://github.com/CarlosLeonCode/clc_forge/compare/v2.2.1...v2.3.0
[2.2.1]: https://github.com/CarlosLeonCode/clc_forge/compare/v2.2.0...v2.2.1
[2.2.0]: https://github.com/CarlosLeonCode/clc_forge/compare/v2.1.0...v2.2.0
[2.1.0]: https://github.com/CarlosLeonCode/clc_forge/compare/v2.0.4...v2.1.0
[2.0.4]: https://github.com/CarlosLeonCode/clc_forge/compare/v2.0.3...v2.0.4
[2.0.3]: https://github.com/CarlosLeonCode/clc_forge/compare/v2.0.2...v2.0.3
[2.0.2]: https://github.com/CarlosLeonCode/clc_forge/compare/v2.0.1...v2.0.2
[2.0.1]: https://github.com/CarlosLeonCode/clc_forge/compare/v2.0.0...v2.0.1
[2.0.0]: https://github.com/CarlosLeonCode/clc_forge/compare/v1.2.19...v2.0.0
[1.2.19]: https://github.com/CarlosLeonCode/clc_forge/releases/tag/v1.2.19
