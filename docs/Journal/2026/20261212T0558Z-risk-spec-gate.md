---
change: risk-spec-gate
date: 2026-12-12T05:58:04Z
---

# risk-spec-gate

## Context
The Loop asks for a spec in `sdds/` on every task, but no guard read one: the spec was an instruction only
(`check_journal` reads audit receipts, not specs). A later change will make the process proportional to risk,
with a quick lane without spec for ordinary changes. Before that instruction is relaxed, the high-risk part has
to be checked by code instead of by the agent's own classification.

## Decision
New optional guard `check_risk_spec` (catalog `manifest: false`, `since: 2.4.0`, JS only, `security` lens,
installed with `update --add-guards check_risk_spec`). Invariant: on a staged commit, every staged file
classified as high risk is named by at least one local spec file.

- Classification is path-based: CI files, migration folders, a directory name or file stem equal to an auth or
  payment word (a whole segment, so `src/authority.js` is not classified), `.env` / `.env.*`, and the harness
  (project config, `.githooks/**`, `tools/guards/**`). Changed files are read with `includeManaged`, so a
  kernel-owned hook counts.
- A file is covered when a spec (`sdds/*/01-spec.md`, `sdds/*/spec.md`, read from the working tree) names its
  path or a folder prefix ending in `/`, as a whole path token: without the token boundary, any spec naming
  another file under the same folder would contain the folder prefix and cover everything below it. A folder
  prefix counts only when it is high risk itself, so a spec naming `src/` in passing does not cover `src/auth/`.
- Only specs changed at or after the HEAD commit time count: old specs stay in `sdds/` and would otherwise cover
  every later change to the paths they name.
- Enforced only in staged mode; last-commit mode (CI, an audit after the commit) and no repository are skipped
  with the reason, because specs are gitignored.
- Config key `risk` (`paths` replaces the classification, `ignore`, `specs`), validated the same way in
  `tools/_config.js` and `tools/_config.py`.
- Violations name the file, the rule group and the spec to create; file contents are never printed.

## Alternatives
- Any spec naming the path, whatever its age: old specs would cover every later change to that path.
- Link by branch name to the spec folder: fails for projects that commit on the default branch.
- Content patterns (password hashing, cookies): catch more, with more false positives; left for a follow-up once
  the path version is in use.
- Fail in last-commit mode / CI: every high-risk change would fail there, since specs are local.
- Default guard on every stack: needs a Python twin and golden snapshot changes; decided together with the
  Rule #0 relaxation.

## Consequences
- Projects that opt in get a commit-time check that a high-risk change has a written spec naming it. It does not
  judge the spec's quality or record a human approval; a stub spec passes and stays visible in `sdds/`.
- High-risk code outside the listed paths is missed unless the project adds it with `risk.paths`.
- Freshness reads file times: touching an old spec makes it count again, and a change split over several commits
  needs its spec updated before each one.
- `.env.example` and similar committed templates match `.env.*`; `risk.ignore` exempts them.
- Default installs and the single-stack golden snapshot are unchanged. The next change can relax the Loop for
  ordinary changes while this guard keeps the high-risk part enforced.
