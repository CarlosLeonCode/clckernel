---
change: ui-reuse-react-parts
date: 2026-11-08T23:25:00Z
---

# ui-reuse-react-parts

## Context
`check_ui_reuse` scanned every changed `.ts`, `.js`, `.tsx` and `.jsx` file of the repository. In a monorepo,
a TypeScript library that builds a standalone HTML string (`<button>`, `<input>` inside a template literal)
failed with `raw-button` / `raw-input`, although the guard's promise is about React UI reusing the shared
primitives. The Next.js guards (`check_performance`, `check_architecture`) already decided per file with the
nearest `package.json`.

## Decision
- Each changed file is judged by its nearest `package.json`, read from the same snapshot
  (`nearestPackageDeps`). A file of a package that depends on neither `react` nor `next` is not checked.
- A file with no `package.json` above it is checked as before, so single-package and fixture repositories
  keep their behavior.
- When every candidate file is outside a React package, the guard is skipped and says so.

## Alternatives
- Limit it to packages that depend on `next`: rejected, the guard can be added with `--add-guards` to a React
  app without Next.js, which would then never be checked.
- Rely on the project's `guard_exclude`: it is a per-path workaround each project would have to maintain.
- Detect HTML inside string literals: heuristic and fragile; the package boundary is the real signal.

## Consequences
- Libraries and backend parts of a monorepo no longer trip the UI reuse rules.
- A package that depends on `react` for another reason is still checked.
- `check_a11y`, `check_responsive` and `check_seo` still scan every part; they can take the same per-package
  rule in a later change.
